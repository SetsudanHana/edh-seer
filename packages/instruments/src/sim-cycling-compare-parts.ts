/** THE PARTS OF A LONG RUN (`sim-cycling-compare.ts --parts DIR`): one file a piece of a deck, written as it is done, so a run that is stopped goes on where it was. A run is ONE verdict: nothing of a part is said before every deck is there, once, from the same code, rules and size (`readParts`, `whole`).
 *  What a part holds is packed (`sealed`), so no figure can be read off a file by the way; its head says which deck and which run it is of, and no more. It is no secret, only nothing that is met by accident. */
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

/** What a run is: parts of two runs that differ in any of it are never joined. */
export type Stamp = Readonly<Record<"commit" | "code" | "derive" | "trials" | "measure" | "rules", string | number | boolean>>;
interface Part { stamp: Stamp; deck: string; /** The sha256 of the deck's cards as they were played. */ cards: string; /** ... and of `sealed`. */ sum: string; sealed: string }
const EXT = ".part.json";
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
export const cardsOf = (d: { commanders: unknown; library: unknown; answers: ReadonlySet<string>; protection: ReadonlySet<string> }): string => sha(JSON.stringify([d.commanders, d.library, [...d.answers].sort(), [...d.protection].sort()]));
export const partFile = (deck: string): string => `${deck.replace(/[^\w.-]/g, "_")}-${sha(deck).slice(0, 8)}${EXT}`;
export function partText(stamp: Stamp, deck: string, cards: string, row: unknown): string {
  const sealed = gzipSync(JSON.stringify(row)).toString("base64");
  return JSON.stringify({ stamp, deck, cards, sum: sha(sealed), sealed } satisfies Part);
}
/** Written beside its name and then given it, so a file that has the name is whole. */
export function writePart(dir: string, stamp: Stamp, deck: string, cards: string, row: unknown): void {
  const to = join(dir, partFile(deck)), by = `${to}.${process.pid}.tmp`;
  writeFileSync(by, partText(stamp, deck, cards, row));
  renameSync(by, to);
}
export interface Parts<R> { rows: Map<string, R>; /** The decks with no part yet. */ missing: string[]; /** Why these parts are not of one run, each a reason to join nothing. */ problems: string[] }
/** Read what is there. `want`: every deck of the run and the sha256 of its cards. */
export function readParts<R>(files: readonly (readonly [string, string])[], want: ReadonlyMap<string, string>, stamp: Stamp): Parts<R> {
  const rows = new Map<string, R>(), problems: string[] = [];
  for (const [name, text] of files) {
    let p: Part;
    try { p = JSON.parse(text) as Part; if (typeof p.deck !== "string" || typeof p.sealed !== "string" || typeof p.stamp !== "object" || p.stamp === null) throw new Error("no part"); } catch { problems.push(`${name}: it is no part of a run`); continue; }
    const other = (Object.keys(stamp) as (keyof Stamp)[]).filter((k) => p.stamp[k] !== stamp[k]).map((k) => `${k} ${p.stamp[k]}, here ${stamp[k]}`);
    if (other.length > 0) problems.push(`${name}: it is of another run (${other.join("; ")})`);
    else if (!want.has(p.deck)) problems.push(`${name}: ${p.deck} is no deck of this run`);
    else if (want.get(p.deck) !== p.cards) problems.push(`${name}: ${p.deck} was played with other cards`);
    else if (sha(p.sealed) !== p.sum) problems.push(`${name}: it is damaged`);
    else if (rows.has(p.deck)) problems.push(`${name}: ${p.deck} is there twice`);
    else rows.set(p.deck, JSON.parse(gunzipSync(Buffer.from(p.sealed, "base64")).toString("utf8")) as R);
  }
  return { rows, missing: [...want.keys()].filter((d) => !rows.has(d)), problems };
}
/** Why these parts make no verdict, or undefined. */
export function whole(p: Parts<unknown>): string | undefined {
  return p.problems.length > 0 ? p.problems.slice(0, 5).join("; ") : p.missing.length > 0 ? `${p.missing.length} decks are missing: ${p.missing.slice(0, 5).join(", ")}` : undefined;
}
export function filesOf(dir: string): [string, string][] { mkdirSync(dir, { recursive: true }); return readdirSync(dir).filter((f) => f.endsWith(EXT)).sort().map((f) => [f, readFileSync(join(dir, f), "utf8")]); }
/** After a measured run that failed: its figures are kept nowhere. */
export function dropParts(dir: string): void { for (const f of readdirSync(dir)) if (f.endsWith(EXT)) rmSync(join(dir, f)); }

// --- the files a run writes, asked for before its games are played and written one by one after them
const why = (path: string, e: unknown): string => `${path}: ${e instanceof Error ? e.message : String(e)}`;
/** What keeps each path from being written, none for a path that can be. */
export function cannotWrite(paths: readonly (string | undefined)[]): string[] {
  const given = paths.filter((p) => p !== undefined), full = given.map((p) => resolve(p));
  return given.flatMap((p, i) => { if (full.indexOf(full[i]!) !== i) return [`${p}: given twice`]; try { closeSync(openSync(p, "a")); return []; } catch (e) { return [why(p, e)]; } });
}
/** Write each file that is asked for; one that fails is named and keeps no other from being written. */
export function writeEach(files: readonly (readonly [string | undefined, () => string])[]): string[] {
  return files.flatMap(([p, text]) => { if (p === undefined) return []; try { writeFileSync(p, text()); return []; } catch (e) { return [why(p, e)]; } });
}
