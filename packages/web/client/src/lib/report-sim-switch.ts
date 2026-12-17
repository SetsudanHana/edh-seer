/** THE NOT-LIVE SWITCH OF THE REPORT'S SIM WORKER (unit 4.9, #1993; owner survey 2, 2026-12-07: built and gated, not deployed under inert seats; the pages and the Worker first go live at O1).
 *
 *  A BUILD-TIME FLAG, OFF BY DEFAULT, modelled on `precon-sim-switch.ts`: `VITE_REPORT_SIM=1` at `vite build` (or in `vite dev`'s environment) turns on the report's sim section and builds the Worker chunk. Read through `import.meta.env`, which Vite replaces at build, so with the
 *  switch off every branch that reaches the Worker (`ReportNext`'s lazy import, `api.static`'s input memo) is removed by the bundler: no Worker chunk, no sim engine in the client, and a plain build is byte-identical to the one before 4.9 (proved by diffing the two `dist` trees, see the PR).
 *  `assemble-deploy` refuses a build with the switch on while the Worker's opponents are inert (`check-sim-deploy.mjs`). */
export const REPORT_SIM_ENV = "VITE_REPORT_SIM";

export function reportSimOn(): boolean {
  // The literal `import.meta.env` is what Vite (build, dev and Vitest) replaces; a node tool that loads this file unbundled has none, so the optional chain answers off there.
  // @ts-ignore (the Functions typecheck config has no `vite/client` types; the client's has them)
  return import.meta.env?.VITE_REPORT_SIM === "1";
}

/** THE SAME ANSWER AS A CONSTANT, for the places that must vanish from a plain build: the bundler folds a module-level constant (and the branch it guards) where it does not fold a call, so with the switch off the lazy import, the Worker chunk and the sim engine are not emitted. */
// @ts-ignore (as in `reportSimOn`)
export const REPORT_SIM_ON: boolean = import.meta.env?.VITE_REPORT_SIM === "1";
