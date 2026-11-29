# Contributing

Thanks for looking. The quickest start needs nothing but Node 24 (`nvm use` reads `.nvmrc`):

```bash
npm install && npm test        # no database, no network, no API key
```

New to the engine? Read [How it works](docs/HOW-IT-WORKS.md) first. The rest of this page is the
project's habits: a few that are not obvious from the code, each of which exists because skipping it
cost something measurable.

## The most useful contribution

**A wrong pairing.** The site prints a sentence for every pairing it finds, which means every
pairing can be checked against the cards and disagreed with. If one is wrong, that is a defect with
a witness attached, and it is worth more than most patches.

[Report a wrong pairing](https://github.com/SetsudanHana/edh-seer/issues/new?template=wrong-edge.yml)
with both card names and the sentence the site printed.

The same goes for a pairing that is **missing** — two cards that obviously work together and were
not paired. Those are harder to find and rarer to receive.

## Getting set up

Node 24 is enough for `npm test` and most engine work: the matcher is pure and its tests
carry their own fixtures. The bins and the measuring instruments also need MongoDB holding the card
corpus — the [corpus figures](README.md#honest-limitations) are in the README — which is not in the
repository:

```bash
docker compose -f packages/data/docker-compose.yml up -d
npm run ingest -w @edh-seer/data      # Scryfall cards and the combo list
```

The normalized clauses come from the one paid step ([Stage 2](docs/pipeline/2-normalize.md)) and
cannot be rebuilt for free. How to run the site locally, the way production runs it, is in
[the runbook](docs/RUNBOOK.md#running-the-product).

## Running the suite

```bash
npm test                        # every workspace, each with its own config
npm test -w @edh-seer/matcher   # one workspace
npm run typecheck               # vitest does NOT typecheck; run this too
npm run lint                    # oxlint: bugs and unused code, not style
npm run lint:bins               # where a script is allowed to live
```

The linter is for **bugs, not style**. `.oxlintrc.json` turns on oxlint's correctness rules and
unused imports, variables and parameters (prefix one with `_` when it is unused on purpose), and
turns off the handful of rules that only restate working code in another idiom. There is no
formatter: the code has one consistent hand style, and a mass reformat would bury every `git blame`
line for no reader. CI fails on any finding. An unused value is worth a second look before you
delete it; the first run found a message that was computed and never rendered.

Three suites in `@edh-seer/data` (the database layer, ingest, flavor names) need a MongoDB and skip
without one. CI runs them against a throwaway `mongo:7`; locally, point them at yours:
`MONGO_TEST_URI=mongodb://localhost:27017 npm test -w @edh-seer/data`. They create and empty their
own test databases, never the corpus.

`npx vitest run` from the repository root runs every package's suite under that package's own
config (the root `vitest.config.ts` lists them as `projects`), in one report; `npx vitest` watches
them all. It used to ignore the per-package configs, so the web client's tests ran without jsdom and
died on `document is not defined` -- a "75 tests fail on a clean checkout" baseline that was quoted
for weeks and was purely the wrong command. That trap is closed; a new package is added to the
root config's list.

The suite is green on a clean checkout. There is no environmental exception — if something is red,
it is the change.

## Where a script goes

Three homes, and the test is what the script is **for**, not what it is named:

| home | what belongs there |
|---|---|
| `packages/*/src/bin/` | **pipeline** — it writes the database or a tracked artifact the product ships, or it is a module with a test |
| `packages/instruments/src/` | **scoring and verification** — it judges the engine's output rather than building anything |
| `research/<package>/` | **one-shot measurement** — a census, sweep or probe that prints and that nothing imports |

`npm run lint:bins` enforces this in both directions, and the direction that bites is the second one:
a `*.test.ts` under `research/` is collected by no vitest project, so it reads as covered while its
coverage is silently missing.

A script that takes flags reads them with `parseArgs` from `node:util`, which rejects a mistyped flag
instead of silently ignoring it. The older scripts slice `process.argv` by hand; convert one when
you are changing it anyway, not in a sweep.

Research scripts import what a package **exports** by its name (`@edh-seer/data`), and reach a module
outside its export map by **relative path**. Adding an export only so a script can be relocated would
grow the public surface for no reader; `research/package.json` declares the packages it imports.

## Measure before and after, and say the number

Every fix here carries its measured effect in the commit message. Three instruments are free to run
(no model, no API key) and are the ones reviewers will ask about. They read the MongoDB corpus, and
`panel-score.ts` also reads the judged panel, which lives only on the maintainer's machine; if you
cannot run them, say so in the PR and the maintainer will:

```bash
npx tsx packages/instruments/src/panel-score.ts          # precision AND retention on the frozen panel
npx tsx packages/instruments/src/population-compare.ts   # edges and reasons, before against after
npx tsx packages/instruments/src/eval-pairs.ts           # the compass
```

A fourth watches **role membership**. `role-ratchet.ts` runs the build-category and answer-class
detectors over every commander-legal card in the corpus and diffs, card by card, against the
tracked `packages/instruments/role-membership.json`. It fails both ways: `card  +role:ramp` is a
card that gained a role, `card  -role:ramp` one that lost it. A `rules.json` edit that moves
membership turns it red; if the move is intended, re-bank and explain every line in the commit. It refuses
to run (check or bank) unless `cardTagsDerived` is at exactly `DERIVE_VERSION`; commander-legal cards with no derived row are ratcheted in `role-membership-untagged.json`:

```bash
npx tsx packages/instruments/src/role-ratchet.ts          # exit 1 on any gained or lost membership
npx tsx packages/instruments/src/role-ratchet.ts --bank   # rewrite the snapshot
```

A fifth watches **clauses derive drops**. `dropped-clauses.ts` reads every commander-legal card's clause
records (the printed-text grammar's, or the stored model answer, whichever derive used) against its
derived row, and keys by card: `<clause>:<verb>` for a clause with a real action and no derived ability,
`<clause>:<verb>:partial` for an action derive reported in `unclaimed` on a clause that does carry an
ability (a tuck beside its gain-life), and `<clause>:spliced` for a twin folded into its partner. The
exclusions (mana lines, a granted token or emblem, a land's own "enters tapped") are listed in the
header of `dropped-clauses-core.ts`. It fails both ways against the tracked
`packages/instruments/dropped-clauses.json`, and refuses to run on a corpus not at `DERIVE_VERSION` or
one whose rows were not derived from the current clause records. **It needs Mongo, so CI does not run
it**: run it after any derive change, beside `role-ratchet.ts`, and explain every moved line when you re-bank:

```bash
npx tsx packages/instruments/src/dropped-clauses.ts          # exit 1 on any new or fixed drop
npx tsx packages/instruments/src/dropped-clauses.ts --bank   # rewrite the snapshot (--silent lists the drops derive did not report)
```

**One command for a `DERIVE_VERSION` bump.** `npm run derive:bump -- --issue N --note "text"` bumps the
constant, re-derives with `--force`, regenerates the fixtures, quality weights, `theme-stats.json` and schema docs, runs both
ratchets and the theme-stats freshness check in check mode (never `--bank`), and runs the three stamp tests. `--restamp` repeats everything but
the bump at the same version; `--dry-run` prints the plan. Needs Mongo and the sourced `packages/tagger/.env`.

**Never quote the panel's precision without the retention figure beside it.** A gate that deletes
every claim it is unsure of scores 100%, so precision alone is not comparable across any change that
shrinks the claim set — and most correctness fixes shrink it.

**Do not trust a number written in a document, including ours.** Re-measure. A stale baseline is how
a real regression gets excused.

## Things that will fail your build for a non-obvious reason

- **Adding a verb is not one edit.** A new `VERB_VOCAB` member trips six gates across three packages
  — the closed-list test, the sentence table, the theme-stats artifact, the effect-kind collections,
  the web client's mechanism rendering, and the generated schema reference. `TRIGGER_CUES` in
  `clause-store.ts` has **no** gate; add its row by hand. See
  [the runbook](docs/RUNBOOK.md#adding-a-verb).
- **`docs/reference/SCHEMA.md` is generated.** Edit the source, then run
  `npx tsx packages/tagger/src/bin/gen-schema-docs.ts`. A test compares the checked-in file against
  the generator.
- **`tokens/` is CI-checked.** `npm run tokens:check` validates the token files and their contrast,
  and CI rebuilds `tokens/theme.css` and fails on any diff. Do not hand-edit the generated CSS.
- **No emoji anywhere** — not in the UI, code, JSON, copy, comments or commit messages. This one is
  a convention rather than a gate, so it is on review to catch. Use a real icon (lucide, inline SVG,
  `currentColor`) or plain words.

## Screenshots

The README and [edhseer.cards/how-it-works](https://edhseer.cards/how-it-works) show six frames of
the real product: four of a report (the commander's map, the game plan, the suggestions and the
manabase) and two of the pages beyond it (a commander page and a precon page). The README opens on an
animated demo of the commander's map (paste, analyse, a card's links, the drawer, a walk and back)
and carries a second of the pages beyond the report (a precon's theme and decklist, the site search, a commander page). They are the first
picture of the product most people see, and a picture of last month's UI is a claim that is no
longer true.

**If your change alters what one of those frames shows, regenerate them in the same PR:**

```bash
npm run build:client -w @edh-seer/web
(cd packages/web && npx vite preview --config client/vite.config.ts --port 5180) &   # from packages/web: the config's root is "client"
npm run screenshots -w @edh-seer/web     # the six frames
npm run demo -w @edh-seer/web            # docs/images/demo.webp; --frames <dir> saves each frame to review
npm run demo -w @edh-seer/web -- --story browse   # docs/images/browse.webp
```

The script (`packages/web/scripts/docs-screenshots.mts`) analyses a fixed Krenko list, crops each
frame from its own heading, and writes the `.webp` files that both pages use. Your UI and
production's card data, so no corpus is needed. Look at the six files before you commit them.

The README banner and the GitHub social preview (`docs/images/`) are drawn by
`npx tsx packages/web/scripts/brand-images.mts` in the site's own fonts and colours. They change only
when the brand does; the social preview is uploaded by hand under Settings > General.

The demo is a storyboard of real clicks (`packages/web/scripts/demo.mts`). If a control it clicks
is renamed or moved, the script fails rather than recording the wrong thing; fix the storyboard in
the same PR.

`screenshots.test.ts` holds the parts a test can see: every frame comes from the script, the page
and the README show the same set, and each file's size matches what the page declares. Whether a
frame is *out of date* no test can tell, which is why it is on the PR checklist.

## Pull requests

Branch, open a PR, get the `test` check green, then squash-merge. The `next (node 26)` job is an early warning for the next Node and never blocks.
Nobody pushes to `main`; branch protection is enforced for administrators too.

A good PR body says what changed, what it was measured against, and what the number did. If a change
is deliberately unmeasurable, say that instead — an explicit "no measurable effect, here is why" is a
fine answer and a silent one is not.

## Reporting a security issue

See [SECURITY.md](SECURITY.md). Please do not open a public issue for it.
