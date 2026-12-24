/** The files a run writes, asked for before its games are played and written one by one after them (`sim-engine-move.ts --mode triggers`). */
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const why = (path: string, e: unknown): string => `${path}: ${e instanceof Error ? e.message : String(e)}`;
/** What keeps each path from being written, none for a path that can be. A file that is there is opened to add to and closed again, so it keeps what it holds; one that is not is made and taken away. */
export function cannotWrite(paths: readonly (string | undefined)[]): string[] {
  const given = paths.filter((p) => p !== undefined), full = given.map((p) => resolve(p));
  return given.flatMap((p, i) => {
    if (full.indexOf(full[i]!) !== i) return [`${p}: given twice`];
    // "ax" makes the file or says it is there already, in one step: nothing can change between a look and the opening.
    try { closeSync(openSync(p, "ax")); unlinkSync(p); return []; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return [why(p, e)]; }
    try { closeSync(openSync(p, "a")); return []; } catch (e) { return [why(p, e)]; }
  });
}
/** Write each file that is asked for; one that fails is named and keeps no other from being written. The text is made here, so one that can not be made is such a failure too. */
export function writeEach(files: readonly (readonly [string | undefined, () => string])[]): string[] {
  return files.flatMap(([p, text]) => { if (p === undefined) return []; try { writeFileSync(p, text()); return []; } catch (e) { return [why(p, e)]; } });
}
