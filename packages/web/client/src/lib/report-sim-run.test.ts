import { expect, test } from "vitest";
import { runSimWorker } from "./report-sim-run.js";

/** A stand-in Worker: the page side of the protocol, with no thread. */
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  posted: unknown[] = [];
  constructor(private readonly react: (w: FakeWorker, m: unknown) => void) {}
  postMessage(m: unknown): void { this.posted.push(m); queueMicrotask(() => this.react(this, m)); }
  terminate(): void { this.terminated = true; }
}
const REQ = { engine: "e".repeat(64), decklist: "1 Sol Ring", commanders: "Jegantha, the Wellspring", base: "/static" };
const asWorker = (w: FakeWorker): Worker => w as unknown as Worker;

test("resolves with the bytes the Worker answers, sends the report's own request form, and terminates the Worker", async () => {
  const w = new FakeWorker((self, m) => self.onmessage?.({ data: { id: (m as { id: number }).id, ok: true, bytes: "{\"schema\":\"edh-seer.sim/1\"}" } }));
  await expect(runSimWorker(REQ, asWorker(w))).resolves.toBe("{\"schema\":\"edh-seer.sim/1\"}");
  expect(w.posted).toEqual([{ kind: "text", id: 1, ...REQ }]);
  expect(w.terminated).toBe(true);
});

test("an error answer rejects with its message", async () => {
  const w = new FakeWorker((self) => self.onmessage?.({ data: { id: 1, ok: false, error: "2 card(s) did not resolve" } }));
  await expect(runSimWorker(REQ, asWorker(w))).rejects.toThrow("2 card(s) did not resolve");
  expect(w.terminated).toBe(true);
});

test("an uncaught Worker error (a chunk that did not load) rejects instead of hanging", async () => {
  const w = new FakeWorker((self) => self.onerror?.({ message: "Failed to fetch dynamically imported module" }));
  await expect(runSimWorker(REQ, asWorker(w))).rejects.toThrow("Failed to fetch");
  expect(w.terminated).toBe(true);
});

test("an unreadable answer rejects", async () => {
  const w = new FakeWorker((self) => self.onmessageerror?.());
  await expect(runSimWorker(REQ, asWorker(w))).rejects.toThrow("could not be read");
});

test("an abort terminates the Worker at once and rejects, so a superseded request stops simulating; an aborted signal never starts one", async () => {
  const w = new FakeWorker(() => undefined);
  const ctl = new AbortController();
  const p = runSimWorker(REQ, asWorker(w), ctl.signal);
  expect(w.terminated).toBe(false);
  ctl.abort();
  await expect(p).rejects.toThrow("superseded");
  expect(w.terminated).toBe(true);
  const w2 = new FakeWorker(() => undefined);
  const done = new AbortController(); done.abort();
  await expect(runSimWorker(REQ, asWorker(w2), done.signal)).rejects.toThrow("superseded");
  expect(w2.posted).toEqual([]);
});
