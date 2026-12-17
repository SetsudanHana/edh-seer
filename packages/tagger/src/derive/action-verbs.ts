/** THE ACTION-VERB TABLES the card form's `Step.op` and the engine census (`matcher/src/sim/clause-census.ts`) both read, moved here verbatim from the census (CF1) so there is one copy: the census sits in
 *  the matcher, which depends on the tagger, so the shared tables live on this side. A stored verb is an ACTION verb after `VERB_ALIAS`; an emit (a `""` ability's event name) is an action only where
 *  `EMIT_ACTION` names it, or where no action in the clause explains it (`EMIT_CAUSES`). */

/** Stored verbs that are one covered verb under another name. */
export const VERB_ALIAS: Readonly<Record<string, string>> = { investigate: "create", "create-token": "create", exiled: "exile" };
/** Verbs that are no action at all. */
export const NO_ACTION: ReadonlySet<string> = new Set(["none"]);

/** An emit is EVENT NOISE when an action in the clause explains it (a sacrifice emits `dies`, a put emits `enters`): then it is no action of its own. Unexplained, it is the action. */
export const EMIT_CAUSES: Readonly<Record<string, readonly string[]>> = {
  dies: ["sacrifice", "destroy", "damage", "fight", "lose-life"],
  enters: ["put", "return", "create", "search", "investigate", "amass", "populate", "copy", "reanimate"],
  leaves: ["return", "exile", "sacrifice", "put", "destroy", "bounce"],
  "counter-added": ["add-counter", "proliferate"],
  "counter-removed": ["remove-counter", "proliferate"],
  draw: ["connive", "explore", "loot", "rummage"],
  discard: ["connive", "loot", "rummage"],
};
/** An emit that names a covered action by another name. */
export const EMIT_ACTION: Readonly<Record<string, string>> = { "create-token": "create", exiled: "exile" };

/** A put's state ("put it onto the battlefield tapped") and a permanent's own ("This land enters tapped"). */
export const PUT_TAPPED = /\b(?:onto the battlefield|enters(?: the battlefield)?|enter(?: the battlefield)?) tapped\b/i;
export const ENTERS_TAPPED = /\benters(?: the battlefield)? tapped\b/i;

/** WHICH OF A CLAUSE'S ACTIONS ARE NOT STEPS (shared by the engine census and the card form's units). `verbs` are the clause's action verbs after `VERB_ALIAS`, `objects` their object text, in record order;
 *  `costActions` are the verbs the clause's own cost performs (`Clause.costActions`). An index in `gone` is
 *   (1) a cost verb: the cost is paid, not performed, and the card form carries it as `Unit.cost` (each cost verb takes the first action with that verb);
 *   (2) the `tap` of a put's state ("put it onto the battlefield tapped"): `tapState` says so, and the put carries `state.tapped`; keyed on the printed words, whatever the put's object, never a tap of "target / all / each / every";
 *   (3) the bare `tap it` of "This land enters tapped" (the land's own replacement).
 *  `costRepeated` says a cost verb was found among the actions: derive stores a cost's verb as an action and an ability too. */
export function settleCost(verbs: readonly string[], objects: readonly string[], costActions: readonly string[], text: string): { gone: ReadonlySet<number>; costRepeated: boolean; tapState: boolean } {
  const gone = new Set<number>();
  let costRepeated = false, tapState = false;
  for (const c of costActions) {
    const want = VERB_ALIAS[c] ?? c;
    const i = verbs.findIndex((v, k) => !gone.has(k) && v === want);
    if (i >= 0) { gone.add(i); costRepeated = true; }
  }
  const puts = verbs.some((v, k) => !gone.has(k) && (v === "put" || v === "return" || v === "create" || v === "search"));
  if (puts && PUT_TAPPED.test(text)) {
    for (let i = verbs.length - 1; i >= 0; i--) if (!gone.has(i) && verbs[i] === "tap" && !/^(?:target|all|each|every)\b/i.test(objects[i] ?? "")) { gone.add(i); tapState = true; }
  } else if (ENTERS_TAPPED.test(text)) {
    for (let i = verbs.length - 1; i >= 0; i--) if (!gone.has(i) && verbs[i] === "tap" && /^(?:it|this|~|them)\b/i.test(objects[i] ?? "")) gone.add(i);
  }
  return { gone, costRepeated, tapState };
}

/** A cost item's verb, from its printed words: "Put a page counter on this artifact" is an add-counter, "Remove a counter" a remove-counter, "Pay 2 life" a lose-life. */
const COST_HEAD: readonly (readonly [RegExp, string])[] = [
  [/^put\b[^,]*\bcounters?\b/i, "add-counter"], [/^remove\b[^,]*\bcounters?\b/i, "remove-counter"], [/^pay\b[^,]*\blife\b/i, "lose-life"],
  [/^sacrifice\b/i, "sacrifice"], [/^discard\b/i, "discard"], [/^exile\b/i, "exile"], [/^return\b/i, "return"], [/^put\b/i, "put"], [/^tap\b/i, "tap"], [/^untap\b/i, "untap"], [/^mill\b/i, "mill"],
];
/** The cost items of a clause's printed cost ("{T}, Sacrifice two lands and this artifact" -> sacrifice "two lands", sacrifice "this artifact"): the verb and the object of each. Mana, {T} and loyalty are no item. */
/** "a Goblin and a Wizard" -> two items: split on the word, with no regex (a `\\s+and\\s+` split is a CodeQL-prone shape). */
function splitAnd(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  for (const w of text.split(" ")) {
    if (w === "") continue;
    if (w.toLowerCase() === "and") { out.push(cur.join(" ")); cur = []; } else cur.push(w);
  }
  out.push(cur.join(" "));
  return out;
}
export function costItemsOf(costText: string): { verb: string; object: string; self: boolean; /** The item opened with its own cost verb after an "and" ("... and sacrifice it"): the stored payment does not carry such an item (`paymentOf` reads the comma items), so the unit cannot settle it. */ joined?: true }[] {
  const out: { verb: string; object: string; self: boolean; joined?: true }[] = [];
  let verb: string | undefined;
  const selfWords = /^(?:this|~|it)\b|\bthis (?:card|creature|artifact|enchantment|land|permanent|equipment|vehicle|token|planeswalker|spell)\b/i;
  for (const raw of costText.split(/,\s*/)) {
    const part = raw.trim();
    if (part === "" || /^\{[^{}]+\}(?:\{[^{}]+\})*$/.test(part)) { verb = undefined; continue; }
    const head = COST_HEAD.find(([re]) => re.test(part));
    // a part with no verb of its own continues the list before it ("Sacrifice a Goblin, a Wizard, and this creature")
    const rest = head ? part.replace(/^\w+\s*/, "") : part.replace(/^and\s+/i, "");
    if (head) verb = head[1];
    if (!verb) continue;
    // A piece after "and" that opens with a cost verb is an item of its own ("Remove a quest counter from this enchantment and sacrifice it": two items, not one counter object), and the verb carries on for the pieces after it.
    for (const o of splitAnd(rest)) {
      let piece = o.trim();
      if (piece === "") continue;
      const next = COST_HEAD.find(([re]) => re.test(piece));
      if (next) { verb = next[1]; piece = piece.replace(/^\w+\s*/, ""); }
      if (piece !== "") out.push({ verb, object: piece, self: selfWords.test(piece), ...(next ? { joined: true as const } : {}) });
    }
  }
  return out;
}
/** A printed life payment ("Pay 1 life" -> "1 life", "Pay X life" -> "x life"): its amount, or undefined for any other wording ("half your life, rounded up", "life equal to ...": left unsettled, never guessed). */
function lifeItem(object: string): string | undefined {
  const m = /^(\d+|x) life$/i.exec(object.trim());
  return m ? m[1]!.toLowerCase() : undefined;
}
/** The lose-life step a "Pay N life" cost produced: the stored step's object is the player paying ("you"), never "1 life", and its amount is the item's own number. Another amount, or another player, is another effect. */
function lifeStepMatches(amount: string, object: string, stepAmount: string | undefined): boolean {
  return /^(?:you|yourself|)$/i.test(object.trim()) && stepAmount !== undefined && stepAmount.trim().toLowerCase() === amount;
}
const NORM_DROP = new Set(["a", "an", "the", "one", "two", "three", "four", "five", "x"]);
/** A cost or step object lower-cased, with whole words that are articles, small number words or digits removed and the punctuation kept, whitespace collapsed.
 *  Split into word / non-word runs and filtered, so it is the same result as a `\b(...)\b` replace without being a regex replace. */
const norm = (o: string): string => o.toLowerCase().split(/(\w+)/).filter((t) => !(NORM_DROP.has(t) || /^\d+$/.test(t))).join("").split(/\s+/).filter((t) => t !== "").join(" ");
/** THE CARD FORM'S COST SETTLEMENT (CF1 review fix): a step is taken off as a cost ONLY where it matches a cost item's object as well as its verb. A self item matches a self step (the action grammar read the card itself, or its words are
 *  "this ..."); a class item matches a step whose object names the same class. A step with a cost verb that no item takes, and an item no step takes while such a step stays, is AMBIGUOUS: the step is kept and `unsettled` says so
 *  (the unit gets `cost: unsettled`). The put's tapped state and a land's own enters-tapped are `settleCost`'s, unchanged. `settleCost` itself is the census's and is left as it was (E5c's snapshot must not move). */
export function settleCostStrict(verbs: readonly string[], objects: readonly string[], selfStep: readonly boolean[], costText: string, text: string, amounts?: readonly string[]): { gone: ReadonlySet<number>; costRepeated: boolean; tapState: boolean; unsettled: boolean } {
  const base = settleCost(verbs, objects, [], text);
  const gone = new Set(base.gone);
  let costRepeated = false, unsettled = false;
  const items = costItemsOf(costText);
  const itemVerbs = new Set(items.map((i) => VERB_ALIAS[i.verb] ?? i.verb));
  const taken = new Set<number>();
  const unmatchedItems: string[] = [];
  for (const item of items) {
    const want = VERB_ALIAS[item.verb] ?? item.verb;
    // CF1b: "Remove a quest counter from this enchantment and sacrifice it": the payment carries the counter and not the sacrifice, so taking the sacrifice step off as the cost would drop it. The step stays and the unit says so.
    if (item.joined === true) { unsettled = true; continue; }
    const life = want === "lose-life" ? lifeItem(item.object) : undefined;
    const k = verbs.findIndex((v, i) => !gone.has(i) && !taken.has(i) && v === want
      && (life !== undefined ? lifeStepMatches(life, objects[i] ?? "", amounts?.[i]) : item.self ? selfStep[i] === true || /^(?:this|~|it)\b/i.test(objects[i] ?? "") : !selfStep[i] && !/^(?:this|~|it)\b/i.test(objects[i] ?? "") && (norm(objects[i] ?? "") === "" || norm(objects[i] ?? "").includes(norm(item.object)) || norm(item.object).includes(norm(objects[i] ?? "")))));
    if (k >= 0) { taken.add(k); gone.add(k); costRepeated = true; } else unmatchedItems.push(want);
  }
  // A step with a cost verb that no item took: an effect that shares the cost's verb (Memory Vessel's exile) or a cost the words did not match; it stays, and the unit says it could not tell when an item went unmatched too.
  const leftover = verbs.some((v, i) => !gone.has(i) && itemVerbs.has(v));
  if (leftover && unmatchedItems.length > 0) unsettled = true;
  return { gone, costRepeated, tapState: base.tapState, unsettled };
}
