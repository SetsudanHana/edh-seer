/** Generates `answer-pool.json`: how many answers of each class EXIST inside each colour identity.
 *
 *  FREE -- Mongo reads only, no model. Most answer rules now read DERIVED abilities (#1266: the
 *  destroy, exile, damage, tuck, shrink, counter and bounce answers), so each card is read with its
 *  `cardTagsDerived` row, loaded as `role-ratchet.ts` loads it; a card with no row reads as no answer
 *  from those rules. Needs derive-corpus run at the current DERIVE_VERSION. (It once read `oracle`
 *  and `typeLine` only, and so covered all ~34k cards without a derived corpus; counting a vocabulary
 *  case against too small a corpus has understated it by two orders of magnitude twice in this
 *  project's history.)
 *
 *  `--check` regenerates and diffs against the committed file without writing, for CI -- the same
 *  contract `gen-vocabulary.ts --check` already ships. The suite's own `answer-pool.test.ts` guards
 *  STRUCTURE (monotonicity under identity superset), which needs no database and therefore runs
 *  every time; this flag is what catches a corpus that has moved underneath it.
 *
 *  SAME SWEEP ALSO GATES `ANSWER_BASELINE` AND `GRAVEYARD_HATE_SHARE` (whole-branch review, final
 *  fix wave). Both tables in `answer-coverage.ts` are hand-transcribed from a corpus count that
 *  moves -- `gameChanger: true` permanents/lands and `answers.graveyard.recurring` matches, split by
 *  type -- and until now nothing re-checked either one against a live corpus, the identical gap
 *  criterion 6 was written to close for `answer-pool.json` itself. `--check` now fails on drift in
 *  either table too, not only the pool. */
import { writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, docToCard, loadConfig } from "@edh-seer/data";
import { createTagsLookup, DERIVE_VERSION, notBannedFilter } from "@edh-seer/tagger";
import { answerClassesOf, loadRules, ruleMatches } from "../rules.js";
import { POOL_CLASSES, identityKey, type AnswerPool } from "../answer-pool.js";
import { ANSWER_BASELINE, GRAVEYARD_HATE_SHARE } from "../answer-coverage.js";

// THE CLIENT'S HAND-COPY IS GATED TOO (2026-08-21 critical-fix wave). `BuildBenchmarks.tsx` cannot
// import `GRAVEYARD_HATE_SHARE` -- `answer-coverage.ts` transitively touches `node:fs` and killed
// the whole app when it tried -- so its `HATE_COUNTS` is a literal, hand-copied RAW COUNT (not the
// share this file's own table carries). A plain regex read of the file as text, checked against the
// same `hateCounts` this sweep already measures: the smallest thing that can catch the two
// disagreeing, and disagreeing silently is exactly how `answer-coverage.ts`'s own comment above
// `GRAVEYARD_HATE_SHARE` used to describe this gap.
// CEILING: regex over a TSX file's source text, not an AST read -- upgrade if `HATE_COUNTS`'s
// shape ever gets more complex than `{ creature: N, artifact: N, enchantment: N }`.
const CLIENT_HATE_FILE = join(
  dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "web", "client", "src", "components", "BuildBenchmarks.tsx",
);

const CHECK = process.argv.includes("--check");
const COLORS = ["W", "U", "B", "R", "G"] as const;
const store = await connect(loadConfig());
const tagsLookup = createTagsLookup(store.db, "derived");

// A STALE OR PARTIAL DERIVE WRITES A SILENTLY WRONG POOL (#1266 review): every derived-reading answer rule
// matches nothing on a card with no row. Refuse to run unless every row is at this code's DERIVE_VERSION, the
// guard role-ratchet carries (inlined: matcher may not import @edh-seer/instruments).
const versions = await store.db.collection("cardTagsDerived")
  .aggregate<{ _id: number | null; n: number }>([{ $group: { _id: "$deriveVersion", n: { $sum: 1 } } }]).toArray();
const stale = versions.filter((g) => g._id !== DERIVE_VERSION);
if (stale.length > 0) {
  console.error(`cardTagsDerived is not at DERIVE_VERSION ${DERIVE_VERSION}: ${stale.map((g) => `v${g._id ?? "none"} x${g.n}`).join(", ")}. Re-run derive-corpus.`);
  await store.close();
  process.exit(1);
}

// The single-type classification the two hand-transcribed tables were counted against: first match
// wins, in this order, so an "Artifact Creature" (etc.) lands on one row and the tables stay a
// partition rather than an overlapping count.
const GAME_CHANGER_CLASSES = ["creature", "artifact", "enchantment", "planeswalker", "land"] as const;
const HATE_CLASSES = ["creature", "artifact", "enchantment"] as const;
// The recurring-hate rule is DERIVED data now (#1266), so a card is read with its `cardTagsDerived` row like every other answer rule.
const rules = loadRules();
const recurringRule = rules.rules.find((r) => r.id === "answers.graveyard.recurring");
if (recurringRule === undefined) throw new Error("rules.json has no answers.graveyard.recurring");
const classify = <T extends readonly string[]>(typeLine: string, classes: T): T[number] | undefined => {
  const tl = typeLine.toLowerCase();
  return classes.find((c) => tl.includes(c));
};

const rows: { m: number; cls: Set<string> }[] = [];
const gameChangerCounts: Record<string, number> = Object.fromEntries(GAME_CHANGER_CLASSES.map((c) => [c, 0]));
const hateCounts: Record<string, number> = Object.fromEntries(HATE_CLASSES.map((c) => [c, 0]));
let hateOther = 0;
let scanned = 0;
let untagged = 0;
for await (const doc of store.db.collection("cards").find(notBannedFilter() as never)) {
  scanned++;
  const d = doc as { colorIdentity?: string[]; typeLine?: string; oracleText?: string; gameChanger?: boolean };
  const tags = await tagsLookup.findOne((doc as { _id: never })._id);
  if (tags === null) untagged++;
  const cls = answerClassesOf({ card: docToCard(doc as never), tags });
  if (cls.size > 0) {
    const ci = (d.colorIdentity ?? []).map((c) => c.toUpperCase());
    rows.push({ m: ci.reduce((m, c) => m | (1 << COLORS.indexOf(c as (typeof COLORS)[number])), 0), cls: new Set(cls.keys()) });
  }

  const typeLine = d.typeLine ?? "";
  if (d.gameChanger === true) {
    const gc = classify(typeLine, GAME_CHANGER_CLASSES);
    if (gc) gameChangerCounts[gc]++; // absent = not a permanent or land (instant/sorcery/battle), excluded
  }
  if (ruleMatches(recurringRule, { card: docToCard(doc as never), tags }, rules)) {
    const hc = classify(typeLine, HATE_CLASSES);
    if (hc) hateCounts[hc]++;
    else hateOther++;
  }
}

const pool: AnswerPool = {};
for (let m = 0; m < 32; m++) {
  // A deck of identity m may play any card whose identity is a SUBSET of m.
  const legal = rows.filter((r) => (r.m & ~m) === 0);
  const key = identityKey(COLORS.filter((_, i) => m & (1 << i)));
  pool[key] = Object.fromEntries(POOL_CLASSES.map((c) => [c, legal.filter((r) => r.cls.has(c)).length]));
}

const out = JSON.stringify(pool, null, 2) + "\n";
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "answer-pool.json");
console.log(`corpus ${scanned} cards (${untagged} with no derived row, so no derived answer), ${rows.length} carry an answer class`);
console.log(`B: ${JSON.stringify(pool.B)}`);
console.log(`WUBRG: ${JSON.stringify(pool.WUBRG)}`);

const gameChangerTotal = Object.values(gameChangerCounts).reduce((a, b) => a + b, 0);
const hateTotal = Object.values(hateCounts).reduce((a, b) => a + b, 0);
console.log(`gameChanger permanents/lands: ${JSON.stringify(gameChangerCounts)} (n=${gameChangerTotal})`);
console.log(`answers.graveyard.recurring typed: ${JSON.stringify(hateCounts)} (n=${hateTotal}, other=${hateOther})`);

// EITHER TABLE DRIFTING FAILS --check, on the same discipline as the pool artifact below: a share
// baked into source at design time and never re-swept is exactly how hierarchy.json sat at 16 of
// 527 subtypes with every test green.
let tableDrift = false;
for (const c of GAME_CHANGER_CLASSES) {
  const measured = gameChangerTotal > 0 ? gameChangerCounts[c] / gameChangerTotal : 0;
  const stated = ANSWER_BASELINE[c] ?? 0;
  if (Math.abs(measured - stated) > 1e-9) {
    console.error(`DRIFT: ANSWER_BASELINE.${c} = ${stated}, measured ${measured} (${gameChangerCounts[c]}/${gameChangerTotal})`);
    tableDrift = true;
  }
}
for (const c of HATE_CLASSES) {
  const measured = hateTotal > 0 ? hateCounts[c] / hateTotal : 0;
  const stated = GRAVEYARD_HATE_SHARE[c] ?? 0;
  if (Math.abs(measured - stated) > 1e-9) {
    console.error(`DRIFT: GRAVEYARD_HATE_SHARE.${c} = ${stated}, measured ${measured} (${hateCounts[c]}/${hateTotal})`);
    tableDrift = true;
  }
}

// THE CLIENT'S RAW-COUNT HAND-COPY, checked the same way -- see the top-of-file comment.
const clientSource = readFileSync(CLIENT_HATE_FILE, "utf8");
const clientMatch = clientSource.match(
  /const HATE_COUNTS = \{ creature: (\d+), artifact: (\d+), enchantment: (\d+) \} as const;/,
);
if (!clientMatch) {
  console.error(`DRIFT: could not find HATE_COUNTS in ${CLIENT_HATE_FILE} -- did its shape change?`);
  tableDrift = true;
} else {
  const [, clientCreature, clientArtifact, clientEnchantment] = clientMatch.map(Number);
  const clientCounts = { creature: clientCreature, artifact: clientArtifact, enchantment: clientEnchantment };
  for (const c of HATE_CLASSES) {
    if (clientCounts[c] !== hateCounts[c]) {
      console.error(`DRIFT: BuildBenchmarks.tsx HATE_COUNTS.${c} = ${clientCounts[c]}, measured ${hateCounts[c]}`);
      tableDrift = true;
    }
  }
}

if (CHECK) {
  const current = readFileSync(target, "utf8");
  if (current !== out || tableDrift) {
    if (current !== out) console.error("DRIFT: answer-pool.json is stale. Re-run without --check.");
    if (tableDrift) console.error("DRIFT: ANSWER_BASELINE, GRAVEYARD_HATE_SHARE (answer-coverage.ts) or BuildBenchmarks.tsx's HATE_COUNTS is stale against the corpus.");
    process.exit(1);
  }
  console.log("answer-pool.json and the three hand-transcribed tables are up to date.");
} else {
  writeFileSync(target, out);
  console.log(`wrote ${target}`);
  if (tableDrift) console.log("NOTE: ANSWER_BASELINE / GRAVEYARD_HATE_SHARE / BuildBenchmarks.tsx HATE_COUNTS drifted -- update by hand (design §4).");
}
await store.close();
