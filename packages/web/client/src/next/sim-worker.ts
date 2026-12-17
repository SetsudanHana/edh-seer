/** THE REPORT'S SIM WORKER (unit 4.9, #1993): the module loaded by `new Worker(new URL("./sim-worker.ts", import.meta.url), { type: "module" })` in `lib/report-sim-run.ts`. All it does is hand each message to `handleSimRequest` and post the answer back;
 *  an uncaught error or an unreadable message also posts an error answer, so the page is never left waiting. Built only when `VITE_REPORT_SIM=1` (the literal `import.meta.env.VITE_REPORT_SIM === "1"` in `ReportNext.tsx` and `api.ts`). */
import { handleSimRequest, type SimRequest, type SimResponse } from "./sim-worker-handler.js";

const scope = self as unknown as { onmessage: ((e: { data: SimRequest; origin: string }) => void) | null; onmessageerror: (() => void) | null; postMessage(m: SimResponse): void };
// A dedicated Worker hears only the page that started it, and the spec gives that message an EMPTY origin; anything else is not ours and is dropped.
scope.onmessage = (e) => {
  if (e.origin !== "" && e.origin !== self.location.origin) return;
  void handleSimRequest(e.data).then((out) => scope.postMessage(out));
};
scope.onmessageerror = () => scope.postMessage({ id: -1, ok: false, error: "the Worker could not read the request" });
