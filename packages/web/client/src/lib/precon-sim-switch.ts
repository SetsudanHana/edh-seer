/** THE NOT-LIVE SWITCH of the precon page's sim section (unit 4.8b; owner survey 2, 2026-12-07: built and gated, not deployed under inert seats; pages first go live at O1).
 *
 *  A BUILD-TIME FLAG, OFF BY DEFAULT: `VITE_PRECON_SIM=1` at `vite build` (or in `vite dev`'s environment) turns the section on. Read through `import.meta.env`, which Vite replaces at build and which is undefined in the Pages Function
 *  bundle, where the answer is therefore always off: the edge fetches no `.sim.json` and writes no table. With the switch off, the page, its crawler block, its record and its fetches are what they were before 4.8b.
 *  `assemble-deploy` refuses a build with the switch on while any sim.json is inert (`check-sim-deploy.mjs`), so the flag cannot reach the live site by accident. A function, not a constant, so a test can set it. */
/** CEILING: THE EDGE HALF OF THIS SWITCH IS ALWAYS OFF OUTSIDE VITEST. Wrangler builds the Pages Functions bundle and defines no `import.meta.env`, so `render-precon.ts` never fetches the sim file or writes the table, even with `VITE_PRECON_SIM=1`. On a direct load
 *  the client takes the edge's inlined record (no `sim`); `loadPrecon` then fetches `<slug>.sim.json` itself, so the React section shows, but the crawler's prerendered table does not. O1 must give the functions bundle the flag (a wrangler `define`, or a generated constant module
 *  that `check-sim-deploy.mjs` also reads) before the pages go live; not built here. */
export const PRECON_SIM_ENV = "VITE_PRECON_SIM";

export function preconSimOn(): boolean {
  // The literal `import.meta.env` is what Vite (build, dev and Vitest) replaces; a Pages Function bundle has none, so the optional chain answers off there.
  // The Functions typecheck config has no `vite/client` types, so `import.meta.env` is untyped there and typed in the client's: `@ts-ignore`, not `@ts-expect-error`, which would fail in the one that has them.
  // @ts-ignore
  return import.meta.env?.VITE_PRECON_SIM === "1";
}
