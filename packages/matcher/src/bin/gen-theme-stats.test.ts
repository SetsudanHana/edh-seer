import { expect, test } from "vitest";
import { fetchTagDocs } from "./gen-theme-stats.js";

const collection = (rows: { oracleId: string }[]) => ({ find: () => (async function* () { yield* rows; })() }) as never;

// #1849: a commander-banned card is derived for its page alone, so the theme IDF must not count it. `banned` has no default, so a caller that forgets it fails typecheck.
test("fetchTagDocs keeps a legal card's row and drops a banned card's", async () => {
  const rows = [{ oracleId: "legal" }, { oracleId: "banned" }];
  expect((await fetchTagDocs(collection(rows), new Set(["banned"]))).map((d) => d.oracleId)).toEqual(["legal"]);
  expect((await fetchTagDocs(collection(rows), new Set())).map((d) => d.oracleId)).toEqual(["legal", "banned"]);
});
