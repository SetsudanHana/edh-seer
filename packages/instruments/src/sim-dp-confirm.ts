/** FREE. THE CONFIRM RUN for the exact-DP test of plain-spell casting (rebuild unit 4.2; spec D1 1.2, 1.3). `goldfish-plain.test.ts` checks SYN-V against the exact DP on S1 (20261129) at 20,000 trials and fails naming this
 *  instrument when a cell is over 1 pp. Here a cell fails only if it is over on S1 at 20,000 AND over on S2 (20261130) at 80,000, for both arms. Exit 1 on a failing cell.
 *  The same rule covers the do-nothing curves of unit 4.4 (spec D1 3.4 F1 and F2): SYN-V with the mulligan off and on, and SYN-VA with it off, series (a) and (b), greedy (SYN-V) and greedy and hold-up (SYN-VA, H1: re-derived, with a mulligan-on arm).
 *  And the held-with-mana-up curves of unit 4.5 (spec D1 3.5 F1 and F2): SYN-A against its closed form (its own curve) and SYN-VA against the DP, greedy (SYN-V) and greedy and hold-up (SYN-VA, H1: re-derived, with a mulligan-on arm).
 *
 *  Usage: npx tsx packages/instruments/src/sim-dp-confirm.ts */
import { confirmArm, confirmDn, confirmHu, DN_CURVES, HU_CURVES, runDn, runHu, runSynV, summarise } from "./sim-dp-confirm-core.js";

const s = summarise([...[0, 2].map((holdUp) => confirmArm(holdUp, runSynV(holdUp))), ...DN_CURVES.map((c) => confirmDn(c, runDn(c))), ...HU_CURVES.map((c) => confirmHu(c, runHu(c)))]);
for (const line of s.lines) console.log(line);
console.log(s.ok ? "dp confirm: PASS" : "dp confirm: FAIL");
process.exit(s.ok ? 0 : 1);
