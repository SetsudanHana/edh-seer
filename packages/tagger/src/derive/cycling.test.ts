import { describe, expect, test } from "vitest";
import type { ClauseRecord } from "../canonicalize.js";
import { deriveAsCorpus } from "../derive-worker.js";
import type { FaceForm } from "../schema.js";
import { cyclingOf } from "./cycling.js";
import fixtures from "./cycling.fixtures.json" with { type: "json" };

/** THE CYCLING LINES OF A CARD (`CardTags.faces`, #1993; CR 702.29a, 702.29e). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-28. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const tagsOf = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags; };
const faces = (name: string): FaceForm[] | undefined => tagsOf(name).faces;
const land = (more: object) => ({ control: "you", token: null, ...more });

describe("cycling, read off the keyword line", () => {
  test.each<[string, object[]]>([
    ["Irrigated Farmland", [{ name: "cycling", cost: "{2}" }]],
    ["Ash Barrens", [{ name: "cycling", cost: "{1}", finds: land({ type: "land", basic: true }) }]],
    ["Valley Rannet", [{ name: "cycling", cost: "{2}", finds: land({ subtype: "mountain" }) }, { name: "cycling", cost: "{2}", finds: land({ subtype: "forest" }) }]],
    ["Angel of the Ruins", [{ name: "cycling", cost: "{2}", finds: land({ subtype: "plains" }) }]],
    ["Step Through", [{ name: "cycling", cost: "{2}", finds: land({ subtype: "wizard" }) }]],
    ["Sojourner's Companion", [{ name: "cycling", cost: "{2}", finds: land({ allTypes: ["artifact", "land"] }) }]],
    ["Homing Sliver", [{ name: "cycling", cost: "{3}", finds: land({ subtype: "sliver" }) }]],
    // The X stays in the cost: a reader that cannot choose one sees it there.
    ["Shark Typhoon", [{ name: "cycling", cost: "{X}{1}{U}" }]],
    // It gives cycling {R} to our lands and prints {2} for itself.
    ["Tectonic Reformation", [{ name: "cycling", cost: "{2}" }]],
    ["Blast from the Past", [{ name: "cycling", cost: "{1}{R}" }]],
  ])("%s", (name, want) => {
    expect(faces(name)).toEqual([{ face: 0, keywords: want }]);
  });
  test("a cost that is no mana, a kind that is no type, and a text that gives cycling or makes it cheaper leave no record", () => {
    for (const name of ["Edge of Autumn", "Sojourner's Enforcermite", "Fluctuator"]) expect(faces(name), name).toBeUndefined();
  });
  test("the record is an addition: the card still says that its keyword line is unread", () => {
    expect(tagsOf("Irrigated Farmland").units!.find((u) => u.clause === 0)!.read.unread).toEqual(["keyword: cycling"]);
  });
  test("a word is a type only when it is one", () => {
    expect(cyclingOf("landcycling {2}")).toEqual({ name: "cycling", cost: "{2}", finds: land({ type: "land" }) });
    expect(cyclingOf("Basic Landcycling {1}{W}")).toEqual({ name: "cycling", cost: "{1}{W}", finds: land({ type: "land", basic: true }) });
    for (const t of ["cycling", "cycling 2", "{1}cycling {2}", "bicycling {2}", "legendary cycling {2}", "cycling {2} each", "flashback {2}"]) expect(cyclingOf(t), t).toBeUndefined();
  });
});
