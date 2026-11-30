import type { RateFamily, RateSpan } from "@edh-seer/matcher/rate";
import { ABILITY_KINDS, REPEATS_LADDER, type FactFilter, type FactKind } from "@edh-seer/matcher/member-facts";
import type { Repeats } from "@edh-seer/tagger";
import { FACT_NATURAL_DIR, FACT_SORTS, type FactSort } from "@edh-seer/matcher/role-facts";
export type { RateFamily } from "@edh-seer/matcher/rate";

/** FIND BY WHAT A CARD CAUSES AND WHAT IT ASKS FOR (spec 2026-09-19, roadmap AJ3).
 *
 *  THE SEARCH IS ASKED IN THE ENGINE'S OWN VOCABULARY, and in no second one. The owner's ruling:
 *  "we should base ourselves on our events not on the does and theme, cause events are does and
 *  theme basically". Measured before it was taken -- lifegain against `gain-life|*` agrees on
 *  1.00, draw on 0.98, tokens on 0.95 -- and where a pair disagrees the ENGINE is wrong and gets
 *  fixed on its own line (mill reads 0.70; roadmap AK1), rather than a second vocabulary living
 *  beside this one under one heading.
 *
 *  WHAT WENT WITH THEM. The `DOES` chips, the strategy select and `applyFacets` are deleted here,
 *  and `facet-index.json` with them. The rate ORDER went too: it was defined only for a single
 *  Does chip carrying a rate family, and no event names one (roadmap AK3). The rate LABELS stay --
 *  `HighSynergyCards` prints them -- and the card pages still ship their rates.
 *
 *  WHAT NO EVENT CAN ASK, and it is the ruling's measured cost (roadmap AK2): mana-generation
 *  (1,702 cards), drain (270), copy-spell (198), clone (169), trigger-doubling (46), extra-turn
 *  (39). Adding mana triggers nothing, so the trigger vocabulary has no word for it. Ramp is
 *  reachable by name and on the report, and is unaskable here until AK2. Copy-spell has since
 *  become an event (`copy|spell`); the picker says which of the rest are unaskable when a player
 *  types one (`unaskable.ts`, #730). */
/** One question about a catalogue field. `must`: the card holds the value; `any`: it holds at least one of this field's
 *  `any` values; `not`: it holds none; `range`: a number field overlaps [min, max], either end optional. */
export type FieldFilter =
  | { field: string; op: "must" | "any" | "not"; value: string }
  | { field: string; op: "range"; min?: number; max?: number };

/** The five type counts and their order keys. */
export type TypeCountSort = "cardtypes" | "fronttypes" | "supertypes" | "subtypes" | "creaturetypes";
export const TYPE_COUNTS = [
  { sort: "cardtypes", param: "cardtypes", min: "cardTypesMin", max: "cardTypesMax", label: "Card types, both faces", unit: "card type" },
  { sort: "fronttypes", param: "fronttypes", min: "frontTypesMin", max: "frontTypesMax", label: "Card types, front face only", unit: "front-face card type" },
  { sort: "supertypes", param: "supertypes", min: "supertypesMin", max: "supertypesMax", label: "Supertypes", unit: "supertype" },
  { sort: "subtypes", param: "subtypes", min: "subtypeCountMin", max: "subtypeCountMax", label: "Subtypes", unit: "subtype" },
  { sort: "creaturetypes", param: "creaturetypes", min: "creatureTypesMin", max: "creatureTypesMax", label: "Creature types", unit: "creature type" },
] as const satisfies readonly { sort: TypeCountSort; param: string; min: keyof EventQuery; max: keyof EventQuery; label: string; unit: string }[];

export interface EventQuery {
  /** Events the card can CAUSE. Every one must match. */
  produce: string[];
  /** Events the card ASKS FOR. Every one must match. */
  consume: string[];
  /** THE SENTENCE'S OTHER TWO OPERATORS (owner, 2026-09-27; `event-terms.ts`). At least one of the
   *  `or` terms must hold, and none of the `not` terms may. Optional, and absent from the URL when
   *  empty, so every link written before them still reads exactly as it did. */
  orProduce?: string[];
  orConsume?: string[];
  notProduce?: string[];
  notConsume?: string[];
  colours: string[];
  /** WHAT THE CARD IS, added 2026-09-21. The owner asked for two things this could not answer:
   *  Slivers, and "show me mill instants which are blue and cost less than 3 mana".
   *
   *  NOT A SECOND VOCABULARY, and the distinction is the 09-19 ruling's own. That ruling deleted
   *  the `DOES` chips and the strategy select because they said what a card DOES in words the
   *  events already said better. A printed type line does not compete with an event -- it is the
   *  same kind of fact as `colours` above, which has sat beside the event facets since the day
   *  they shipped. The deck-build agent's first run is the measured case: Inalla's whole deck is a
   *  creature type, and with no way to ask for one it abused "provides a Wizard to sacrifice" as a
   *  proxy and took the false positives that brings. */
  types: string[];
  subtypes: string[];
  /** PRINTED KEYWORD ABILITIES, all of them -- the same AND as `types`. 811 distinct over 16,302
   *  cards, which is a typeahead and not a row of chips, exactly like the subtypes. */
  keywords: string[];
  /** THE CARD'S OWN COLOURS, which is NOT `colours` above. That one is colour IDENTITY and asks
   *  what deck a card is legal in; this asks what the card IS. 1,751 of 32,334 cards answer the
   *  two differently, which is why Scryfall splits `c:` from `id:` and why this is a second row
   *  rather than a rename -- `colors` in the URL was identity the day it shipped. */
  cardColours: string[];
  /** NOT, ON THE THREE WORD ROWS (#1782): the card must NOT have this type, subtype or keyword. The same
   *  `and`/`not` joining the event terms have; absent from the URL when empty (`nottype`, `notsubtype`,
   *  `notkeyword`), so every link written before them reads as it did. */
  notTypes?: string[];
  notSubtypes?: string[];
  notKeywords?: string[];
  /** ANY OF, ONE LEVEL (#1782). Within a word row the chips in one of these lists form one OR group: at least one must
   *  hold, ANDed with the row's must chips, its never chips and the rest of the query. Absent when empty, so every
   *  link written before them reads as it did. Cross-row OR is not a thing here. */
  orTypes?: string[];
  orSubtypes?: string[];
  orKeywords?: string[];
  /** ROWS OFF THE SEARCH CATALOGUE (#1782): a field no bespoke row covers, asked by its path id. Order is the URL's. */
  fieldFilters?: FieldFilter[];
  /** HOW MANY TYPES THE CARD HAS, as ranges, zero a real bound. Card types are CR 205.2a (kindred counts,
   *  supertypes do not); `cardTypes` reads every face, `frontTypes` the front face only. These need the
   *  search catalogue (named lists, the faces group). */
  cardTypesMin?: number;
  cardTypesMax?: number;
  frontTypesMin?: number;
  frontTypesMax?: number;
  supertypesMin?: number;
  supertypesMax?: number;
  subtypeCountMin?: number;
  subtypeCountMax?: number;
  creatureTypesMin?: number;
  creatureTypesMax?: number;
  /** A changeling is every creature type (CR 702.73a), so a NOT-creature-type term hides it. `keep` shows it anyway
   *  (`changelings=keep`). Not a question: a way to read the answer. */
  keepChangelings?: boolean;
  /** The ability rows must hold on ONE ability (#1786, `sameability=1`): the catalogue rows about abilities are then wrapped as `ability( … )`. Not a question of its own: it changes what the ability rows mean together. */
  sameAbility?: boolean;
  /** MANA VALUE AS A RANGE, both ends inclusive, either end optional (owner, 2026-09-21: "not
   *  everyone looks for just X or less"). It was a bare ceiling until then, and `?mv=N` still
   *  reads as `mvMax` so no link already shared changes meaning.
   *
   *  ZERO IS A REAL BOUND, which is why every one of these is `undefined`-checked and never tested
   *  for truthiness: "power 0 to 0" asks for the Ornithopters. */
  mvMin?: number;
  mvMax?: number;
  powMin?: number;
  powMax?: number;
  touMin?: number;
  touMax?: number;
  /** HOW THE ASKED EVENTS HAPPEN (owner, 2026-10-24): which kind of ability does it, how often it
   *  can, and how much per occurrence. They narrow the `and` and `or` event terms, never the `not`
   *  ones, and only through ONE ability: a card passes when a single ability that causes (or asks
   *  for) the event meets all three (`memberPasses`). With no event asked they narrow nothing.
   *
   *  On the CAUSES side the amount is the size of one occurrence; on the CARES ABOUT side it is a
   *  replacement's change to the event it hears ("plus 2", "double") -- an asker has no size of its
   *  own on record. */
  abilityKinds?: FactKind[];
  /** At least this often, on `REPEATS_LADDER`. */
  repeatsMin?: Repeats;
  /** Per-occurrence size, both ends inclusive and optional, zero a real bound -- like `mvMin`. */
  amountMin?: number;
  amountMax?: number;
  /** Keep "X" and "equal to its power" causers too when a size range is set. */
  amountVariable?: boolean;
  /** A replacement's change only: adds ("plus") or multiplies ("times"). */
  amountChange?: "plus" | "times";
  /** Show only the cards the ability filters skipped without judging (`unjudgedLeftOut`), in the
   *  order the normal list would use. Not a question and not a filter row: a way to look at what the
   *  filters left out, so it survives reload and share. */
  skipped?: boolean;
  /** How the kept rows are ordered. Absent means `orderOf`'s default. `effect` is HOW MUCH THE
   *  CARD DOES at what it was asked to cause (owner 2026-09-23, AN3): the deck-build run found rare
   *  events outranking good cards -- Ashnod's Altar 242nd on "sacrifices a creature" -- and reached
   *  staples "only by already knowing their names and typing them in". `partners` is the artifact's
   *  own order, best connected first. */
  sort?: "effect" | "partners" | "mv" | "name" | "pow" | "tou" | TypeCountSort | FactSort;
  /** Which end comes first. Absent means the order's own natural direction (`NATURAL_DIR`), so a
   *  link written before the control existed still reads the way it did. */
  dir?: "asc" | "desc";
  /** THE SECOND AND LATER KEYS (#1787), each with its own end. Rows the first key ties are ordered by these in turn, then by the name.
   *  Absent = one key, which is the whole of every link written before `sort=a:desc,b:asc` existed. */
  thenBy?: { sort: SortKey; dir?: "asc" | "desc" }[];
  /** WHAT A LINK'S `sort=` ASKED THAT NO ORDER ANSWERS (an unknown key, a key named twice, a direction that is neither): one line each, shown on the page. Never silently dropped. */
  sortIssues?: string[];
}

export type SortKey = NonNullable<EventQuery["sort"]>;

/** EACH ORDER'S NATURAL END. Connections, power and toughness read biggest first; mana value
 *  cheapest first; names A to Z. The URL carries `dir` only when the reader turned it round. */
export const NATURAL_DIR: Record<NonNullable<EventQuery["sort"]>, "asc" | "desc"> = {
  effect: "desc", partners: "desc", mv: "asc", name: "asc", pow: "desc", tou: "desc",
  cardtypes: "desc", fronttypes: "desc", supertypes: "desc", subtypes: "desc", creaturetypes: "desc",
  // THE FACT ORDERS (#1873), read off the one role the query filters on: repeats most often first, cost cheapest, timing fastest, rate highest per mana.
  ...FACT_NATURAL_DIR,
};

/** THE ORDER A QUERY READS IN. A CAUSE IS MEASURED: asked what a card causes, the default is how
 *  much it does. With no cause there is nothing to measure, so `effect` -- the default or a link
 *  carrying it -- reads as connections rather than as an order with no input. */
export function orderOf(q: EventQuery): NonNullable<EventQuery["sort"]> {
  const measured = q.produce.length > 0;
  const order = q.sort ?? (measured ? "effect" : "partners");
  return order === "effect" && !measured ? "partners" : order;
}

/** REPEATED PARAMS, NEVER A JOINED LIST. 274 of the 1,187 keys contain a comma
 *  (`fills|creature,enchantment|-|-`, measured 2026-09-19), so a split cannot recover what a join
 *  destroyed -- and the longest key is 118 characters, which three of still fits any URL.
 *
 *  `does` AND `theme` ARE NOT READ. An old link carrying them lands on an unfiltered page, which
 *  is a smaller lie than answering a question the vocabulary no longer has. */
export const SORT_KEYS = new Set(["effect", "partners", "mv", "name", "pow", "tou", "cardtypes", "fronttypes", "supertypes", "subtypes", "creaturetypes", ...FACT_SORTS]);

/** ONE BOUND OUT OF THE URL. A BAD ONE IS NO FILTER, NOT ZERO: `?mvmax=abc` reading as "at most 0
 *  mana" would answer a question nobody asked with a confident empty list. Zero itself IS allowed,
 *  which is the whole reason this returns an object to spread rather than a number. */
const bound = (raw: string | null): number | undefined => {
  if (raw === null || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
};

/** The NOT params of the three word rows. */
const WORD_NOT_PARAMS = [["notTypes", "nottype"], ["notSubtypes", "notsubtype"], ["notKeywords", "notkeyword"]] as const;

/** The any-of params of the three word rows. */
const WORD_ANY_PARAMS = [["orTypes", "ortype"], ["orSubtypes", "orsubtype"], ["orKeywords", "orkeyword"]] as const;

/** THE GENERIC ROWS' PARAMS: `<fieldId>:<value>` split at the FIRST colon (a path id never holds one, a value may), and
 *  `<fieldId>:<min>..<max>` for a range. A malformed one is kept as a filter that names it, so the page can say it does
 *  not know it rather than lose it. */
const FIELD_SET_PARAMS = [["must", "f"], ["any", "fany"], ["not", "fnot"]] as const;
const FIELD_PARAMS = ["f", "fany", "fnot", "frange"] as const;

function fieldFiltersFromParams(p: URLSearchParams): FieldFilter[] {
  const out: FieldFilter[] = [];
  for (const [op, param] of FIELD_SET_PARAMS) {
    for (const raw of p.getAll(param)) {
      if (raw.length === 0) continue;
      const at = raw.indexOf(":");
      out.push(at < 0 ? { field: raw, op, value: "" } : { field: raw.slice(0, at), op, value: raw.slice(at + 1) });
    }
  }
  for (const raw of p.getAll("frange")) {
    // A BAD BOUND IS NO BOUND, BUT THE FIELD STAYS: the page can then say it does not know a field it was asked about.
    const at = raw.indexOf(":");
    const field = at < 0 ? raw : raw.slice(0, at);
    if (field.length === 0) continue;
    const dots = at < 0 ? -1 : raw.indexOf("..", at + 1);
    const min = dots < 0 ? undefined : bound(raw.slice(at + 1, dots));
    const max = dots < 0 ? undefined : bound(raw.slice(dots + 2));
    out.push({ field, op: "range", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
  }
  return out;
}

/** The `or` and `not` terms' params, one per field. */
const OPERATOR_PARAMS = [
  ["orProduce", "orproduce"], ["orConsume", "orconsume"], ["notProduce", "notproduce"], ["notConsume", "notconsume"],
] as const;

/** `sort=mv` with `dir=desc` (every older link), or `sort=cardtypes:desc,mv:asc` (#1787): the first key is `sort`/`dir`, the rest are `thenBy`.
 *  A key an order does not exist for, a key named twice and a direction that is neither asc nor desc are SAID in `issues`, and the rest still apply. */
export function sortFromParams(raw: string | null, dirParam: string | null): Pick<EventQuery, "sort" | "dir" | "thenBy" | "sortIssues"> {
  if (raw === null || raw === "") return dirParam === "asc" || dirParam === "desc" ? { dir: dirParam } : {};
  const issues: string[] = [];
  const keys: { sort: SortKey; dir?: "asc" | "desc" }[] = [];
  for (const part of raw.split(",")) {
    const colon = part.indexOf(":");
    const key = (colon < 0 ? part : part.slice(0, colon)).trim();
    const d = colon < 0 ? undefined : part.slice(colon + 1).trim();
    if (key === "") continue;
    if (!SORT_KEYS.has(key)) { issues.push(`There is no order called "${key}".`); continue; }
    if (keys.some((k) => k.sort === key)) { issues.push(`"${key}" is named twice; the second is ignored.`); continue; }
    if (d !== undefined && d !== "asc" && d !== "desc") { issues.push(`"${d}" is not a direction for "${key}" (asc or desc); its own end is used.`); keys.push({ sort: key as SortKey }); continue; }
    keys.push({ sort: key as SortKey, ...(d ? { dir: d } : {}) });
  }
  const [first, ...rest] = keys;
  // THE OLD `dir` PARAM STILL TURNS THE FIRST KEY ROUND when the key itself names no end.
  const firstDir = first?.dir ?? (dirParam === "asc" || dirParam === "desc" ? dirParam : undefined);
  return {
    ...(first ? { sort: first.sort } : {}),
    ...(firstDir ? { dir: firstDir } : {}),
    ...(rest.length > 0 ? { thenBy: rest } : {}),
    ...(issues.length > 0 ? { sortIssues: issues } : {}),
  };
}

export function eventsFromParams(p: URLSearchParams): EventQuery {
  // THE OLD CEILING, STILL READ. `?mv=3` is live on the deployed site and in every link shared
  // since #423; it meant "3 or less" and it still does. `mvmax` wins where both are present.
  const legacyMv = bound(p.get("mv"));
  const mvMax = bound(p.get("mvmax")) ?? legacyMv;
  const ranges = {
    mvMin: bound(p.get("mvmin")), mvMax,
    powMin: bound(p.get("powmin")), powMax: bound(p.get("powmax")),
    touMin: bound(p.get("toumin")), touMax: bound(p.get("toumax")),
  };
  return {
    produce: p.getAll("produce").filter((k) => k.length > 0),
    consume: p.getAll("consume").filter((k) => k.length > 0),
    ...Object.fromEntries(OPERATOR_PARAMS
      .map(([field, param]) => [field, p.getAll(param).filter((k) => k.length > 0)] as const)
      .filter(([, v]) => v.length > 0)),
    colours: [...(p.get("colors") ?? "")].filter((c) => "WUBRGC".includes(c)),
    types: p.getAll("type").filter((k) => k.length > 0),
    subtypes: p.getAll("subtype").filter((k) => k.length > 0),
    keywords: p.getAll("keyword").filter((k) => k.length > 0),
    cardColours: [...(p.get("cardcolors") ?? "")].filter((c) => "WUBRGC".includes(c)),
    ...Object.fromEntries(Object.entries(ranges).filter(([, v]) => v !== undefined)),
    ...Object.fromEntries(WORD_NOT_PARAMS
      .map(([field, param]) => [field, p.getAll(param).filter((k) => k.length > 0)] as const)
      .filter(([, v]) => v.length > 0)),
    ...Object.fromEntries(WORD_ANY_PARAMS
      .map(([field, param]) => [field, p.getAll(param).filter((k) => k.length > 0)] as const)
      .filter(([, v]) => v.length > 0)),
    ...(() => { const f = fieldFiltersFromParams(p); return f.length > 0 ? { fieldFilters: f } : {}; })(),
    ...Object.fromEntries(TYPE_COUNTS.flatMap((c) => [[c.min, bound(p.get(`${c.param}min`))], [c.max, bound(p.get(`${c.param}max`))]] as const)
      .filter(([, v]) => v !== undefined)),
    ...(p.get("changelings") === "keep" ? { keepChangelings: true } : {}),
    ...(p.get("sameability") === "1" ? { sameAbility: true } : {}),
    ...sortFromParams(p.get("sort"), p.get("dir")),
    ...effectFromParams(p),
  };
}

/** THE EFFECT FILTERS OUT OF THE URL. An unknown word is dropped, not guessed at -- the same rule a
 *  bad bound follows. */
function effectFromParams(p: URLSearchParams): Partial<EventQuery> {
  const kinds = [...new Set(p.getAll("ability"))].filter((k): k is FactKind => (ABILITY_KINDS as readonly string[]).includes(k));
  const repeats = p.get("repeats") ?? "";
  const amountMin = bound(p.get("amtmin"));
  const amountMax = bound(p.get("amtmax"));
  return {
    ...(kinds.length > 0 ? { abilityKinds: kinds } : {}),
    ...((REPEATS_LADDER as readonly string[]).includes(repeats) ? { repeatsMin: repeats as Repeats } : {}),
    ...(amountMin !== undefined ? { amountMin } : {}),
    ...(amountMax !== undefined ? { amountMax } : {}),
    ...(p.get("skipped") === "1" ? { skipped: true } : {}),
    ...(p.get("amtvar") === "1" ? { amountVariable: true } : {}),
    ...(p.get("amtop") === "plus" || p.get("amtop") === "times" ? { amountChange: p.get("amtop") as "plus" | "times" } : {}),
  };
}

/** WHAT THE EFFECT FILTERS ASK OF ONE SIDE'S MEMBERS. The size reads on a causer; an asker reads it only with the change op;
 *  "include variable" means a causer's "X", and the change op an asker's replacement. */
export function factFilterOf(q: EventQuery, side: "makes" | "pays"): FactFilter {
  return {
    ...(q.abilityKinds && q.abilityKinds.length > 0 ? { kinds: q.abilityKinds } : {}),
    ...(q.repeatsMin !== undefined ? { minRepeats: q.repeatsMin } : {}),
    // THE RANGE READS A CAUSER'S SIZE, AND ON THE ASKING SIDE ONLY A REPLACEMENT'S CHANGE (op set).
    // Askers state no amount of their own, so a range carried there with no op failed every one and
    // emptied `?produce=X&consume=Y&amtmin=1&amtmax=1` with no notice (review of #1339).
    ...(side === "makes" || q.amountChange !== undefined ? {
      ...(q.amountMin !== undefined ? { amountMin: q.amountMin } : {}),
      ...(q.amountMax !== undefined ? { amountMax: q.amountMax } : {}),
    } : {}),
    ...(side === "makes" && q.amountVariable === true ? { includeVariable: true } : {}),
    ...(side === "pays" && q.amountChange !== undefined ? { changeOp: q.amountChange } : {}),
  };
}

export function eventsToParams(q: EventQuery, p: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(p);
  for (const k of [
    "produce", "consume", ...OPERATOR_PARAMS.map(([, param]) => param), "colors", "type", "subtype", "keyword", "cardcolors", "sort", "dir",
    ...WORD_NOT_PARAMS.map(([, param]) => param), ...WORD_ANY_PARAMS.map(([, param]) => param), ...FIELD_PARAMS, "changelings", "sameability",
    ...TYPE_COUNTS.flatMap((c) => [`${c.param}min`, `${c.param}max`]),
    // `mv` IS DELETED AND NEVER WRITTEN. It is read for the links that already carry it and
    // rewritten as `mvmax`, so the legacy spelling does not propagate into new ones.
    "mv", "mvmin", "mvmax", "powmin", "powmax", "toumin", "toumax",
    "ability", "repeats", "amtmin", "amtmax", "amtvar", "amtop", "skipped",
  ]) out.delete(k);
  for (const k of q.produce) out.append("produce", k);
  for (const k of q.consume) out.append("consume", k);
  for (const [field, param] of OPERATOR_PARAMS) for (const k of q[field] ?? []) out.append(param, k);
  if (q.colours.length > 0) out.set("colors", q.colours.join(""));
  for (const k of q.types) out.append("type", k);
  for (const k of q.subtypes) out.append("subtype", k);
  for (const k of q.keywords) out.append("keyword", k);
  for (const [field, param] of WORD_NOT_PARAMS) for (const k of q[field] ?? []) out.append(param, k);
  for (const [field, param] of WORD_ANY_PARAMS) for (const k of q[field] ?? []) out.append(param, k);
  for (const [op, param] of FIELD_SET_PARAMS) {
    for (const f of q.fieldFilters ?? []) if (f.op === op) out.append(param, `${f.field}:${f.value}`);
  }
  for (const f of q.fieldFilters ?? []) {
    if (f.op === "range") out.append("frange", `${f.field}:${f.min ?? ""}..${f.max ?? ""}`);
  }
  if (q.keepChangelings === true) out.set("changelings", "keep");
  if (q.sameAbility === true) out.set("sameability", "1");
  for (const c of TYPE_COUNTS) {
    if (q[c.min] !== undefined) out.set(`${c.param}min`, String(q[c.min]));
    if (q[c.max] !== undefined) out.set(`${c.param}max`, String(q[c.max]));
  }
  if (q.cardColours.length > 0) out.set("cardcolors", q.cardColours.join(""));
  for (const [name, v] of [
    ["mvmin", q.mvMin], ["mvmax", q.mvMax], ["powmin", q.powMin],
    ["powmax", q.powMax], ["toumin", q.touMin], ["toumax", q.touMax],
  ] as const) if (v !== undefined) out.set(name, String(v));
  for (const k of q.abilityKinds ?? []) out.append("ability", k);
  if (q.repeatsMin !== undefined) out.set("repeats", q.repeatsMin);
  if (q.amountMin !== undefined) out.set("amtmin", String(q.amountMin));
  if (q.amountMax !== undefined) out.set("amtmax", String(q.amountMax));
  if (q.amountVariable === true) out.set("amtvar", "1");
  if (q.amountChange !== undefined) out.set("amtop", q.amountChange);
  if (q.skipped === true) out.set("skipped", "1");
  // THE DEFAULT IS NOT WRITTEN DOWN. `?sort=partners` in every shared link is noise, and it would
  // pin the order against a future change of default. The default depends on the query (a cause
  // makes it `effect`), so it is compared against the query's own.
  const def = q.produce.length > 0 ? "effect" : "partners";
  if (q.thenBy && q.thenBy.length > 0) {
    // MORE THAN ONE KEY: every key is written with its end, `sort=cardtypes:desc,mv:asc`, and `dir` is not written (it would say the same twice).
    const first = orderOf(q);
    const chain = [{ sort: first, dir: q.dir ?? NATURAL_DIR[first] }, ...q.thenBy.map((t) => ({ sort: t.sort, dir: t.dir ?? NATURAL_DIR[t.sort] }))];
    out.set("sort", chain.map((k) => `${k.sort}:${k.dir}`).join(","));
  } else {
    if (q.sort && q.sort !== def) out.set("sort", q.sort);
    if (q.dir && q.dir !== NATURAL_DIR[orderOf(q)]) out.set("dir", q.dir);
  }
  return out;
}

/** Does this card pass the characteristic half of the query? The event half is answered from the
 *  membership index; this is answered from the row itself, which is why it lives here. */
export function compileCharacteristics(
  q: Pick<EventQuery, "types" | "subtypes" | "keywords" | "cardColours"
    | "mvMin" | "mvMax" | "powMin" | "powMax" | "touMin" | "touMax">,
  /** WHAT THIS ARTIFACT CAN ANSWER, not only what the words are. `colours` says whether its rows
   *  carry `c` at all -- see the colourless branch below for why that needs saying out loud. */
  vocab: { types: string[]; subtypes: string[]; keywords: string[]; colours?: boolean },
): (card: { t?: number[]; s?: number[]; k?: number[]; mv?: number; pow?: number; tou?: number; c?: number }) => boolean {
  // THE NAMES BECOME CODES ONCE, NOT ONCE PER CARD. Resolving them inside the predicate meant a
  // 488-entry `indexOf` scan per card per chosen subtype, over 25,582 rows, re-run on every
  // keystroke of the name field -- about twelve million string comparisons to answer one letter.
  //
  // A NAME THE VOCABULARY DOES NOT KNOW YIELDS -1 AND MATCHES NOTHING, deliberately: the tables
  // load asynchronously, and a filter that silently stopped applying while they were in flight
  // would show cards that do not answer the question.
  const types = q.types.map((n) => vocab.types.indexOf(n));
  const subtypes = q.subtypes.map((n) => vocab.subtypes.indexOf(n));
  const keywords = q.keywords.map((n) => vocab.keywords.indexOf(n));
  const { mvMin, mvMax, powMin, powMax, touMin, touMax } = q;
  // THE CARD IS AT LEAST THESE COLOURS, which is Scryfall's `c:` and not the identity row's
  // fits-in: "Blue" answers every blue card including Dimir, "Blue, Black" answers the ones that
  // are both. Colourless is exclusive of the five, as it is in the identity row.
  const wantColourless = q.cardColours.includes("C");
  const colourMask = wantColourless ? 0 : COLOUR_BIT_MASK(q.cardColours);
  // AN ARTIFACT WITHOUT COLOURS ANSWERS NO COLOUR QUESTION. This is the one of the four new
  // dimensions that does not fail closed on its own: a missing `c` means colourless on a fresh
  // artifact -- the build omits the field only when the mask is 0 -- but EVERY row of an artifact
  // built before today is missing it, so "Colourless" would answer with the whole corpus. The
  // keyword row fails closed for free (an unknown word is -1 and matches nothing) and so do
  // `pow`/`tou` (absent is excluded); this one has to be told.
  //
  // NOT HYPOTHETICAL: `npm run deploy` ships `static-out/` and nothing rebuilds it, and code has
  // already gone out against a stale artifact once (Samut, 2026-09-05). A silent wrong answer is
  // worse than a missing one, which is the rule this repo keeps.
  const canAnswerColours = vocab.colours !== false;
  return (card) => {
    // EVERY CHOSEN TYPE MUST MATCH, the same AND the event chips use -- "artifact creature" is a
    // real question and two chips is how it is asked.
    for (const code of types) if (code < 0 || !(card.t ?? []).includes(code)) return false;
    for (const code of subtypes) if (code < 0 || !(card.s ?? []).includes(code)) return false;
    for (const code of keywords) if (code < 0 || !(card.k ?? []).includes(code)) return false;
    if (q.cardColours.length > 0 && !canAnswerColours) return false;
    if (wantColourless) { if ((card.c ?? 0) !== 0) return false; }
    else if (colourMask !== 0 && ((card.c ?? 0) & colourMask) !== colourMask) return false;
    // ABSENT `mv` IS ZERO, which is what the artifact means by leaving it out.
    const mv = card.mv ?? 0;
    if (mvMin !== undefined && mv < mvMin) return false;
    if (mvMax !== undefined && mv > mvMax) return false;
    // AN ABSENT POWER IS NOT ZERO, unlike an absent mana value. 242 cards print `*`, `1+*` or `X`
    // and the build omits the field for them, along with everything that prints no power at all:
    // answering "power 0" for a Tarmogoyf or an Island would be a claim, and this engine says
    // nothing instead. A VEHICLE DOES print one and does answer, which is Scryfall's rule too.
    if (powMin !== undefined || powMax !== undefined) {
      if (card.pow === undefined) return false;
      if (powMin !== undefined && card.pow < powMin) return false;
      if (powMax !== undefined && card.pow > powMax) return false;
    }
    if (touMin !== undefined || touMax !== undefined) {
      if (card.tou === undefined) return false;
      if (touMin !== undefined && card.tou < touMin) return false;
      if (touMax !== undefined && card.tou > touMax) return false;
    }
    return true;
  };
}

/** THE WUBRG BITS, and the browser's copy of the build's table. `identityMask` in `partners-core`
 *  is the original; importing it here would drag the matcher graph into a Cloudflare Function that
 *  has no node types, which is the `inject.ts` trap CLAUDE.md records. Five constants, pinned by a
 *  test on both sides rather than by an import. */
const COLOUR_BIT_MASK = (colours: readonly string[]): number => {
  const bit: Record<string, number> = { W: 1, U: 2, B: 4, R: 8, G: 16 };
  return colours.reduce((m, c) => m | (bit[c] ?? 0), 0);
};

/** WHAT A COLOUR CHIP MEANS, AND IT IS NOT THE SAME QUESTION ON THE TWO PAGES (owner 2026-09-19).
 *
 *  A card list is read while BUILDING a deck, so `colors=RG` means "playable in a RG deck": the
 *  card's identity sits inside the chosen one, and a colourless card sits inside every one. A
 *  commander list is read to CHOOSE a commander, where a mono-red commander is a different deck
 *  from a RG one -- so it stays EXACT.
 *
 *  THIS REVERSES THE 2026-09-08 RULING, FOR CARDS ONLY. That ruling read "EXACT IDENTITY ON BOTH
 *  PAGES ... a fits-in subset was built first and rejected on sight", and it is written here
 *  rather than deleted so the next reader knows it was decided twice and why it changed.
 *
 *  `C` IS UNCHANGED BY THE REVERSAL: colourless only, on both pages, and exclusive of the five.
 *  Every identity already contains the colourless cards, so "red and colourless" is a redundant
 *  question and not a wider one. */
export function coloursFit(identity: string, colours: string[], mode: "cards" | "commanders"): boolean {
  if (colours.length === 0) return true;
  if (colours.includes("C")) return identity === "";
  if (mode === "commanders") return identity.length === colours.length && colours.every((c) => identity.includes(c));
  return [...identity].every((c) => colours.includes(c));
}

/** THE AND. Every event narrows; the shortest list leads, so the walk is over the smallest input
 *  rather than over the 24,982-member one. No lists at all is not "everything" -- the caller asks
 *  only when it has events, and an empty answer for an empty question would hide that. */
export function intersect(lists: number[][]): Set<number> {
  if (lists.length === 0) return new Set();
  const sorted = [...lists].sort((a, b) => a.length - b.length);
  const rest = sorted.slice(1).map((l) => new Set(l));
  return new Set(sorted[0]!.filter((id) => rest.every((s) => s.has(id))));
}

/** THE RATE, BOTH ENDS PRINTED (owner 2026-09-17: floor and ceiling, never one number): "3 cards
 *  / 1 mana", "0–9 cards / 3 mana", "0+ damage / 4 mana" for an open ceiling, and for a repeatable
 *  activation whose first yield includes the cast, "1 card / 8 mana, then 1 / 4"; Sol Ring reads
 *  "2 mana / 1 mana, then 2 / 0", Llanowar Elves "1 mana / 1 mana, then 1 / 0, from next turn". */
/** The unit each family prints, singular and plural. Mill counts cards; life loss prints as life
 *  and the chip label in front says whose. */
const UNIT: Record<RateFamily, [string, string]> = {
  cards: ["card", "cards"], damage: ["damage", "damage"], mana: ["mana", "mana"], life: ["life", "life"],
  "life-loss": ["life", "life"], mill: ["card", "cards"], tokens: ["token", "tokens"], counters: ["counter", "counters"],
  search: ["card", "cards"], recursion: ["card", "cards"], untap: ["permanent", "permanents"], flicker: ["permanent", "permanents"], copies: ["copy", "copies"],
};
/** The family in a player's words, for "top 5% of draw rates". */
export const RATE_FAMILY_LABEL: Record<RateFamily, string> = {
  cards: "draw", damage: "damage", mana: "mana", life: "lifegain", "life-loss": "life loss", mill: "mill",
  tokens: "token", counters: "counter", search: "tutor", recursion: "recursion", untap: "untap", flicker: "flicker", copies: "copy",
};
export function rateLabel([floor, floorMana, ceiling, ceilingMana, delayed]: RateSpan, family: RateFamily, size?: string): string {
  const span = ceiling === null ? `${floor}+` : ceiling === floor ? `${floor}` : `${floor}–${ceiling}`;
  const [singular, plural] = UNIT[family];
  // THE TOKEN'S SIZE beside the count: "2 1/1 tokens / 2 mana". A 1/1 and a 4/4 are not the same token.
  const unit = `${size ? `${size} ` : ""}${ceiling === 1 && floor === 1 ? singular : plural}`;
  const then = ceiling !== null && ceilingMana !== floorMana ? `, then ${ceiling} / ${ceilingMana}` : "";
  // SUMMONING SICKNESS (CR 302.6) is printed, not priced: a turn has no exchange rate in mana.
  return `${span} ${unit} / ${floorMana} mana${then}${delayed ? ", from next turn" : ""}`;
}

/** ONE FILTER ROW'S IDENTITY. The panel is a list of rows a reader ADDS (owner, 2026-09-21: the
 *  first card sat at 772px of a 930px viewport, so 83% of the screen was chrome before a result).
 *
 *  `typeline` IS ONE KIND OVER TWO PARAMS, which is the owner's question answered ("why type and
 *  subtype is not one like on scryfall"). They were already one question: every term in this query
 *  ANDs, which is exactly what `t:` does on Scryfall, and the 487 words are 13 types and 474
 *  subtypes with NO word in both -- so a merged control resolves each choice to its own param
 *  without ever having to ask which was meant. Only the control merged; the params did not, so
 *  every link shared before today still opens the search it named. */
export type FilterKind =
  | "colours" | "cardColours" | "typeline" | "typeCounts" | "keywords"
  | "mv" | "power" | "toughness"
  | "produce" | "consume"
  | "abilityKind" | "repeats" | "amount";

/** THE ORDER THE ROWS ARE DRAWN IN, and it is fixed rather than the order they were added: a
 *  reader's own panel and the link they share are the same question, and rows that shuffle between
 *  the two make them look like different ones. Cheapest question first. */
export const FILTER_KINDS: FilterKind[] = [
  // WHAT THE CARD IS, then what it COSTS, then what it DOES. Three groups a player already thinks
  // in, and the events last because they are the question only this engine can answer -- a reader
  // who came for them scrolls past nothing to reach them, since none of this is drawn unasked.
  "colours", "cardColours", "typeline", "typeCounts", "keywords",
  "mv", "power", "toughness",
  "produce", "consume",
  // HOW THE EVENTS HAPPEN, after the events they narrow (owner, 2026-10-24).
  "abilityKind", "repeats", "amount",
];

/** THE THREE ROWS THAT NARROW THE EVENTS rather than the cards: they answer nothing alone. */
export const EFFECT_KINDS: readonly FilterKind[] = ["abilityKind", "repeats", "amount"];

/** WHICH ROWS THE URL IS ALREADY ASKING FOR. Derived, never stored: a link carrying
 *  `?subtype=sliver&mv=3` has to arrive with those two rows open and filled, or a shared search
 *  lands on a page that does not show what it asks. A row the reader has added but not yet filled
 *  has no param to be found in, and is the caller's business to remember.
 *
 *  `sort` IS NOT A KIND. An order applies with nothing asked, so there is no "add" that turns it on
 *  and nothing to remove; it belongs beside the count, not in a list of questions. */
export function filterKindsOf(q: EventQuery): FilterKind[] {
  const asked: Record<FilterKind, boolean> = {
    colours: q.colours.length > 0,
    cardColours: q.cardColours.length > 0,
    typeline: q.types.length > 0 || q.subtypes.length > 0 || (q.notTypes?.length ?? 0) > 0 || (q.notSubtypes?.length ?? 0) > 0
      || (q.orTypes?.length ?? 0) > 0 || (q.orSubtypes?.length ?? 0) > 0,
    typeCounts: TYPE_COUNTS.some((c) => q[c.min] !== undefined || q[c.max] !== undefined),
    keywords: q.keywords.length > 0 || (q.notKeywords?.length ?? 0) > 0 || (q.orKeywords?.length ?? 0) > 0,
    // EITHER END IS THE SAME ROW. "3 or more" is a range with no ceiling and still the mana value
    // question; two rows for one dimension would let a reader remove half of it.
    mv: q.mvMin !== undefined || q.mvMax !== undefined,
    power: q.powMin !== undefined || q.powMax !== undefined,
    toughness: q.touMin !== undefined || q.touMax !== undefined,
    // ANY TERM ON THE SIDE, whatever its operator: `produce` is the question "what it makes".
    produce: q.produce.length + (q.orProduce?.length ?? 0) + (q.notProduce?.length ?? 0) > 0,
    consume: q.consume.length + (q.orConsume?.length ?? 0) + (q.notConsume?.length ?? 0) > 0,
    abilityKind: (q.abilityKinds?.length ?? 0) > 0,
    repeats: q.repeatsMin !== undefined,
    amount: q.amountMin !== undefined || q.amountMax !== undefined || q.amountVariable === true || q.amountChange !== undefined,
  };
  return FILTER_KINDS.filter((k) => asked[k]);
}

/** THE ROW'S OWN PARAMS, CLEARED, AND NOBODY ELSE'S. Removing a row is the only way back to "not
 *  asked" for it, so a kind that also clears a neighbour would silently narrow a search the reader
 *  still wanted -- and `sort` survives every removal, because it was never one of the questions. */
export function withoutFilterKind(q: EventQuery, kind: FilterKind): EventQuery {
  switch (kind) {
    case "colours": return { ...q, colours: [] };
    case "cardColours": return { ...q, cardColours: [] };
    case "keywords": { const { notKeywords: _n, orKeywords: _o, ...rest } = q; return { ...rest, keywords: [] }; }
    // BOTH, because one row asked both. Clearing only the one the reader last typed would leave the
    // row gone from the panel and its other param still narrowing the list, which is the shape of
    // "the filter I removed is still filtering".
    case "typeline": { const { notTypes: _a, notSubtypes: _b, orTypes: _c, orSubtypes: _d, ...rest } = q; return { ...rest, types: [], subtypes: [] }; }
    case "typeCounts": {
      const next: EventQuery = { ...q };
      for (const c of TYPE_COUNTS) { delete next[c.min]; delete next[c.max]; }
      return next;
    }
    // BOTH ENDS, and by DELETING rather than setting 0: a bound of zero is a real question
    // ("power 0 to 0" asks for the Ornithopters) and this is the reader saying they have none.
    case "mv": { const { mvMin: _a, mvMax: _b, ...rest } = q; return rest; }
    case "power": { const { powMin: _a, powMax: _b, ...rest } = q; return rest; }
    case "toughness": { const { touMin: _a, touMax: _b, ...rest } = q; return rest; }
    case "produce": { const { orProduce: _a, notProduce: _b, ...rest } = q; return { ...rest, produce: [] }; }
    case "consume": { const { orConsume: _a, notConsume: _b, ...rest } = q; return { ...rest, consume: [] }; }
    case "abilityKind": { const { abilityKinds: _a, ...rest } = q; return rest; }
    case "repeats": { const { repeatsMin: _a, ...rest } = q; return rest; }
    case "amount": { const { amountMin: _a, amountMax: _b, amountVariable: _c, amountChange: _d, ...rest } = q; return rest; }
  }
}
