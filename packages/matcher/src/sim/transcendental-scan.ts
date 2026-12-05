/** THE TRANSCENDENTAL SCANNER (rebuild unit 4.1, spec D1 §6). Test support: nothing on the sim path imports it.
 *
 *  Walks the VALUE-import graph of an entry with esbuild's metafile. esbuild erases `import type` and
 *  unused-type imports from TypeScript, so a type-only import is NOT followed: a type pulls no code
 *  into a bundle, so it cannot run a banned call. Then scans every reached `.ts` source with its
 *  comments stripped.
 *
 *  Approximate: it is a text scan, not a parse (the repo's `typescript` 7 has no
 *  JS API), so a banned word inside a STRING also matches. A hit is then a false positive to fix by rewording. */
import { build } from "esbuild";
import { readFileSync } from "node:fs";

/** IEEE 754 basic operations agree across engines, and so do these: each is exact or correctly rounded. Every OTHER use of the `Math`
 *  identifier is flagged, which also catches aliases (`const { exp } = Math`, `const M = Math`) and `Math["exp"]`. */
export const ALLOWED_MATH = ["imul", "floor", "ceil", "round", "min", "max", "abs", "sqrt"] as const;

export interface Hit { line: number; what: string; text: string }

/** Source with `//` and block comments blanked (newlines kept, so line numbers hold). A small lexer, not a parser:
 *  it knows strings, template literals (with nested `${}`) and regex literals, so a quote inside a regex does not
 *  swallow the code after it. A `/` opens a regex when the last significant character cannot end an operand. */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let last = ""; // last significant (non-space, non-comment) character of the code seen so far
  let lastWord = "";
  const braces: number[] = []; // for each open template `${`, the brace depth to return to
  let depth = 0;
  const regexOk = (): boolean => last === "" || "(,=:[!&|?{};+-*%<>~^".includes(last) || ["return", "typeof", "case", "in", "of"].includes(lastWord);
  const readTemplate = (): void => {
    out += "`"; i++;
    readTemplateResume();
  };
  while (i < src.length) {
    const c = src[i]!, n = src[i + 1];
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") out += "\n"; i++; }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      out += c; i++;
      while (i < src.length && src[i] !== c && src[i] !== "\n") {
        if (src[i] === "\\") { out += src[i]! + (src[i + 1] ?? ""); i += 2; continue; }
        out += src[i]; i++;
      }
      out += c; i++;
      last = c;
      continue;
    }
    if (c === "`") { readTemplate(); continue; }
    if (c === "/" && regexOk()) {
      out += c; i++;
      let cls = false;
      while (i < src.length && (src[i] !== "/" || cls) && src[i] !== "\n") {
        if (src[i] === "\\") { out += src[i]! + (src[i + 1] ?? ""); i += 2; continue; }
        if (src[i] === "[") cls = true; else if (src[i] === "]") cls = false;
        out += src[i]; i++;
      }
      out += "/"; i++;
      last = "/";
      continue;
    }
    if (c === "{") depth++;
    if (c === "}") {
      depth--;
      if (braces.length > 0 && braces[braces.length - 1] === depth) { braces.pop(); out += "}"; i++; readTemplateResume(); continue; }
    }
    out += c; i++;
    if (/\s/.test(c)) continue;
    if (/[A-Za-z0-9_$]/.test(c)) { lastWord = /[A-Za-z0-9_$]/.test(src[i - 2] ?? "") ? lastWord + c : c; } else lastWord = "";
    last = c;
  }
  return out;
  function readTemplateResume(): void {
    while (i < src.length) {
      const c = src[i]!;
      if (c === "\\") { out += c + (src[i + 1] ?? ""); i += 2; continue; }
      if (c === "`") { out += c; i++; last = "`"; return; }
      if (c === "$" && src[i + 1] === "{") { out += "${"; i += 2; braces.push(depth); depth++; last = "{"; return; }
      out += c; i++;
    }
  }
}

const BANNED = new RegExp(
  [
    String.raw`\bMath\b(?!\s*\.\s*(?:${ALLOWED_MATH.join("|")})\b)(?:\s*\.\s*\w+)?`, // any other use of `Math`, bare, aliased, computed or a banned member
    String.raw`\*\*`, // the exponent operator, and `**=`
    String.raw`\blocaleCompare\b`,
    String.raw`\bIntl\b`,
    String.raw`\bDate\b`,
  ].join("|"),
  "g",
);

export function scanSource(src: string): Hit[] {
  const hits: Hit[] = [];
  stripComments(src).split("\n").forEach((text, i) => {
    for (const m of text.matchAll(BANNED)) hits.push({ line: i + 1, what: m[0].replace(/\s+/g, ""), text: text.trim().slice(0, 120) });
  });
  return hits;
}

/** Every `.ts` source file on the entry's value-import graph, repo-relative. */
export async function importGraph(entry: string, root: string): Promise<string[]> {
  const r = await build({
    entryPoints: [entry], bundle: true, write: false, metafile: true, platform: "neutral", format: "esm",
    logLevel: "silent", absWorkingDir: root, mainFields: ["module", "main"],
  });
  return Object.keys(r.metafile.inputs).filter((f) => /\.tsx?$/.test(f)).sort();
}

export async function scanGraph(entry: string, root: string): Promise<{ modules: string[]; hits: (Hit & { file: string })[] }> {
  const modules = await importGraph(entry, root);
  const hits = modules.flatMap((file) => scanSource(readFileSync(`${root}/${file}`, "utf8")).map((h) => ({ ...h, file })));
  return { modules, hits };
}
