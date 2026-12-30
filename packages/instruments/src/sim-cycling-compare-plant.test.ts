/** FAULTS PLANTED IN THE ENGINE ITSELF (#1993): a copy of `legacy.ts` with one line wrong (`sim-cycling-compare-plants.ts`) plays the whole run, the product call with it, and the dry pass must say so. The faults of `sim-cycling-compare-run.test.ts` are put into what the engine TELLS; an engine that plays wrongly and tells it truly is asked for here. */
import { afterEach, describe, expect, test, vi } from "vitest";
import { DECKS, dry, found } from "./sim-cycling-compare-decks.js";
import { PLANTS } from "./sim-cycling-compare-plants.js";

vi.setConfig({ testTimeout: 120_000 });
// The copy lies in a directory of its own, and every module that asks for the engine gets it.
vi.mock("@edh-seer/matcher/sim-engine-legacy", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path"), { plantedEngine } = await import("./sim-cycling-compare-plants.js");
  const dir = mkdtempSync(join(tmpdir(), "edh-planted-")), file = join(dir, "legacy.ts");
  try { writeFileSync(file, plantedEngine()); return (await import(/* @vite-ignore */ file)) as object; } finally { rmSync(dir, { recursive: true, force: true }); }
});
const world = globalThis as { PLANT?: string };
afterEach(() => { delete world.PLANT; });

test("with every plant asleep the copy is the engine: the decks are sound", () => { for (const make of Object.values(DECKS)) expect(found(dry(make()))).toEqual({}); });
describe("an engine that plays wrongly is caught", () => {
  test.each(Object.entries(PLANTS))("%s", (name, p) => {
    world.PLANT = name;
    const r = dry(DECKS[p.deck](), { quiet: true });
    expect(Object.keys(found(r))).toContain(p.fault);
    expect(r.faults[p.fault].first.map((x) => x.replace(/^(?:greedy|hold-up) (?=game)/, "")).join("\n")).toMatch(p.says);
  });
});
test("at the end step before our turn no land may be played, so the tapped land is as good", () => {
  world.PLANT = "with no colour missing the untapped land is not asked for";
  const told = (late: boolean): string[] => Object.keys(found(dry(DECKS.kinds(), { quiet: true, cycling: (e) => [{ ...e, late: e.late || late }] })));
  expect([told(false).includes("found"), told(true).includes("found")]).toEqual([true, false]);
});
