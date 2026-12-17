/** RUN THE REPORT'S SIM IN A WEB WORKER (unit 4.9, #1993): one Worker per call, terminated when it answers. Resolves with the `sim.json` bytes; REJECTS on a failed request, an uncaught Worker error (including a chunk that did not load) and an unreadable answer, so a caller never hangs.
 *  Only ever imported behind `reportSimOn()`. `engine` is the sim's graph hash, a build-time constant (`VITE_REPORT_SIM_ENGINE`, set by `client/vite.config.ts`). */
import type { SimRequest, SimResponse } from "../next/sim-worker-handler.js";

export function runSimWorker(request: Omit<Extract<SimRequest, { kind: "text" }>, "id" | "kind">, worker: Worker = new Worker(new URL("../next/sim-worker.ts", import.meta.url), { type: "module" }), signal?: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const done = (f: () => void): void => { signal?.removeEventListener("abort", onAbort); worker.terminate(); f(); };
    /** A superseded request: the Worker is terminated at once and the promise rejects, so a stale Worker does not keep simulating. */
    const onAbort = (): void => done(() => reject(new DOMException("the sim request was superseded", "AbortError")));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<SimResponse>) => done(() => (e.data.ok ? resolve(e.data.bytes) : reject(new Error(e.data.error))));
    worker.onerror = (e: ErrorEvent) => done(() => reject(new Error(e.message || "the sim Worker failed")));
    worker.onmessageerror = () => done(() => reject(new Error("the sim Worker's answer could not be read")));
    worker.postMessage({ kind: "text", id: 1, ...request } satisfies SimRequest);
  });
}
