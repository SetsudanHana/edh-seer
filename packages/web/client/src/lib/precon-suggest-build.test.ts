import { expect, test } from "vitest";
import type { NamedGroup } from "@edh-seer/matcher/suggestions";
import { preconSuggestions, type SuggestSource } from "./precon-suggest-build.js";
import type { AnalyzeResponse } from "../types.js";

const data = {
  commanderColorIdentity: ["U", "B"],
  report: {
    commanders: ["Cmdr"],
    axis: [{ tag: "sac", weight: 1 }],
    cards: [{ name: "Cmdr", isCommander: true }, { name: "Sol Ring" }, { name: "Sol Ring" }, { name: "Compo", isCompanion: true }, { name: "Front", cardName: "Front // Back" }],
  },
} as unknown as AnalyzeResponse;

test("the build asks for the report's distinct non-commander cards, the commanders' slugs, the sorted identity, and the plan from the report's axis", async () => {
  let seen: Parameters<SuggestSource["suggestionsFor"]>[0] | undefined;
  const lookup: SuggestSource = {
    nameIndex: async () => [{ name: "Cmdr", slug: "cmdr" }],
    suggestionsFor: async (d) => { seen = d; return [{ job: "ramp", deck: [{ name: "Sol Ring", e: 1, p: 1 }], total: 1, candidates: [{ name: "Cmdr", e: 1, p: 1, sharesKey: false, gameChanger: false }, { name: "Mind Stone", e: 1, p: 0, sharesKey: false, gameChanger: false }] }] satisfies NamedGroup[]; },
  };
  const block = (await preconSuggestions(lookup, data, ["Cmdr"]))!;
  expect(seen!.names).toEqual(["Front // Back", "Sol Ring"]);
  expect(seen!.commanders).toEqual(["cmdr"]);
  expect(seen!.identity).toEqual(["B", "U"]);
  // A tag the axis names is on plan; one it does not is not.
  expect(seen!.onPlan("sac")).toBe(true);
  expect(seen!.onPlan("nothing-like-it")).toBe(false);
  // The record: the label, and a commander never a candidate.
  expect(block.map((g) => [g.label, g.candidates.map((c) => c.name)])).toEqual([["Ramp", ["Mind Stone"]]]);
});

test("a commander the index does not hold, or a lookup with no block, gives no block", async () => {
  const none: SuggestSource = { nameIndex: async () => [], suggestionsFor: async () => [] };
  expect(await preconSuggestions(none, data, ["Cmdr"])).toBeNull();
  expect(await preconSuggestions({ nameIndex: async () => [{ name: "Cmdr", slug: "cmdr" }], suggestionsFor: async () => null }, data, ["Cmdr"])).toBeNull();
});
