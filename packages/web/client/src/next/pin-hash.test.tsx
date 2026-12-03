import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import App from "../App.js";
import * as api from "../api.js";
import { SAMPLE } from "../fixtures.js";
import { rememberLookup } from "../lib/analysis-lookup.js";
import { encodeShare, payloadFromHash } from "../lib/share-link.js";
import { tagName } from "@edh-seer/engine";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** `analyse` writes `#deck=` with raw `history.pushState/replaceState`, which the router never sees, so the router's own `hash` goes stale (#1925).
 *  The pin must be written against the address bar. */
const analysis = () => {
  const response = {
    ...SAMPLE,
    report: { ...SAMPLE.report, axis: [{ tag: "token", weight: 1 }, { tag: "enters:creature", weight: 0.5 }] },
  };
  rememberLookup(response, { readStateOf: () => "grammar-read" });
  return response;
};
const TOKEN = tagName("token");

test("analyse in place on /report/next, then pin: the new #deck= is still in the URL beside ?plan=", async () => {
  vi.spyOn(api, "analyzeDeck").mockImplementation(async () => analysis());
  window.history.replaceState(null, "", "/report/next");
  render(<App />);
  await userEvent.type(await screen.findByLabelText("Decklist"), "1 Impact Tremors");
  await userEvent.click(screen.getByRole("button", { name: /analyze/i }));
  await screen.findByRole("checkbox", { name: TOKEN }, { timeout: 5000 });
  // `analyse` writes the hash after it has set the report.
  await waitFor(() => expect(payloadFromHash(window.location.hash)).toBeTruthy());
  const payload = payloadFromHash(window.location.hash);
  await userEvent.click(screen.getByRole("checkbox", { name: TOKEN }));
  expect(window.location.search).toBe("?plan=token");
  expect(payloadFromHash(window.location.hash)).toBe(payload);
  await userEvent.click(screen.getByRole("button", { name: "Clear the pin" }));
  expect(window.location.search).toBe("");
  expect(payloadFromHash(window.location.hash)).toBe(payload);
});

test("open link A, re-analyse to B, then pin: the URL keeps B and does not rewind to A", async () => {
  vi.spyOn(api, "analyzeDeck").mockImplementation(async () => analysis());
  const a = (await encodeShare({ commanders: "1 Krenko, Mob Boss", decklist: "1 Impact Tremors" }))!;
  const b = (await encodeShare({ commanders: "1 Krenko, Mob Boss", decklist: "1 Sol Ring" }))!;
  expect(a).not.toBe(b);
  window.history.replaceState(null, "", `/report/next#deck=${a}`);
  // The opening analysis ends with its own `replaceState("#deck=…")` (after `setData`): watch for that call, so the re-run below cannot be overwritten by it.
  const writes = vi.spyOn(window.history, "replaceState");
  render(<App />);
  await screen.findByRole("checkbox", { name: TOKEN }, { timeout: 5000 });
  await waitFor(() => expect(writes.mock.calls.some((c) => String(c[2]).startsWith("#deck="))).toBe(true));
  // What `analyse` does for a re-run: a raw replaceState the router never sees.
  window.history.replaceState(window.history.state, "", `#deck=${b}`);
  await userEvent.click(screen.getByRole("checkbox", { name: TOKEN }));
  expect(payloadFromHash(window.location.hash)).toBe(b);
  expect(window.location.search).toBe("?plan=token");
});
