import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { CardDoc } from "@edh-seer/data/docs";
import type { CardTags } from "@edh-seer/tagger";
import App from "../App.js";
import * as api from "../api.js";
import { SAMPLE } from "../fixtures.js";
import { rememberLookup } from "../lib/analysis-lookup.js";
import { encodeShare, payloadFromHash } from "../lib/share-link.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** What `analyzeDeckStatic` does: a fresh response object with its lookup kept beside it. */
const analysis = () => {
  const response = { ...SAMPLE };
  rememberLookup(response, {
    findByName: async (n) => ({ _id: n, name: n } as unknown as CardDoc),
    findOne: async (id) => (id.startsWith("krenko") ? ({ clauseSource: "model" } as unknown as CardTags) : null),
  });
  return response;
};

test("a deck link at /report/next renders the new report, stays on the path and does not run the current report", async () => {
  const spy = vi.spyOn(api, "analyzeDeck").mockImplementation(async () => analysis());
  const payload = (await encodeShare({ commanders: "1 Krenko, Mob Boss", decklist: "1 Impact Tremors" }))!;
  window.history.replaceState(null, "", `/report/next?plan=x#deck=${payload}`);
  render(<App />);
  await screen.findByText(/How each card in this deck was read/, undefined, { timeout: 5000 });
  expect(spy).toHaveBeenCalledTimes(1);
  expect(window.location.pathname).toBe("/report/next");
  expect(window.location.search).toBe("?plan=x");
  expect(payloadFromHash(window.location.hash)).toBe(payload);
  expect(screen.queryByTestId("recognition-theme")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: /model-read/ })).toBeTruthy());
});

test("with no deck at /report/next the page says it needs one and offers the paste box, then analyses in place", async () => {
  vi.spyOn(api, "analyzeDeck").mockImplementation(async () => analysis());
  window.history.replaceState(null, "", "/report/next?plan=x");
  render(<App />);
  expect(await screen.findByText(/This page needs a deck/)).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Decklist"), "1 Impact Tremors");
  await userEvent.click(screen.getByRole("button", { name: /analyze/i }));
  await screen.findByText(/How each card in this deck was read/, undefined, { timeout: 5000 });
  expect(window.location.pathname).toBe("/report/next");
  expect(window.location.search).toBe("?plan=x");
});
