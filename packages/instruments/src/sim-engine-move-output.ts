/** The files a run writes, asked for before its games are played and written one by one after them (`sim-engine-move.ts --mode triggers`). */
import { closeSync, openSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const why = (path: string, e: unknown): string => `${path}: ${e instanceof Error ? e.message : String(e)}`;
/** What keeps each path from being written, none for a path that can be. Each is opened once, to add to, and closed again: a file that is there keeps what it holds, and one that is not is made empty and stays, for the run to fill. */
export function cannotWrite(paths: readonly (string | undefined)[]): string[] {
  const given = paths.filter((p) => p !== undefined), full = given.map((p) => resolve(p));
  return given.flatMap((p, i) => {
    if (full.indexOf(full[i]!) !== i) return [`${p}: given twice`];
    try { closeSync(openSync(p, "a")); return []; } catch (e) { return [why(p, e)]; }
  });
}
/** Write each file that is asked for; one that fails is named and keeps no other from being written. The text is made here, so one that can not be made is such a failure too. */
export function writeEach(files: readonly (readonly [string | undefined, () => string])[]): string[] {
  return files.flatMap(([p, text]) => { if (p === undefined) return []; try { writeFileSync(p, text()); return []; } catch (e) { return [why(p, e)]; } });
}
