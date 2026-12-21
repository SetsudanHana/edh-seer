/** Unit-bearing rows for the simulate-level tests that once ran the flag-off engine (E5b T8-3, #1993). Every row is a REAL fixture row (`clause-run-cards.json`, `clause-search-cards.json`) with only the name, cost and, where said, the one thing under test changed; oracle text is the fixture's, never typed here. */
import type { DeckCard } from "../../../types.js";
import runCards from "./clause-run-cards.json" with { type: "json" };
import searchCards from "./clause-search-cards.json" with { type: "json" };
import randomDiscardCards from "./clause-random-discard-cards.json" with { type: "json" };

const subj = { control: "you", token: null };
const row = (rows: unknown, name: string): DeckCard => {
  const f = (rows as Record<string, { card: unknown; tags: unknown }>)[name];
  if (!f) throw new Error(`no fixture row ${name}`);
  return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard;
};
export const runRow = (name: string): DeckCard => row(runCards, name);
export const randomDiscardRow = (name: string): DeckCard => row(randomDiscardCards, name);
export const searchRow = (name: string): DeckCard => row(searchCards, name);
export const renameRow = (dc: DeckCard, name: string, manaCost: string, manaValue: number, extra: Record<string, unknown> = {}): DeckCard => { dc.card = { ...dc.card, name, manaCost, manaValue, ...extra } as never; return dc; };

/** A synthetic one-clause card shaped like Staff of Nin's row: its units and abilities replaced by the given ones (clause-run.test.ts's `synth`). The ability's effect kind is blank, so only the unit can draw. */
export function synthRow(name: string, typeLine: string, manaCost: string, mv: number, text: string, unit: Record<string, unknown>, ability: Record<string, unknown>): DeckCard {
  const dc = runRow("Staff of Nin");
  dc.card = { ...dc.card, name, typeLine, manaCost, manaValue: mv, oracleText: text, keywords: [] } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, ...unit }];
  (dc.tags as any).abilities = [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", ...ability }];
  return dc;
}
const drawAb = { kind: "triggered", effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] };
/** "At the beginning of your end step, draw a card." as clause-run.test.ts's `endDrawer`, under the given name and cost. */
export const endStepDrawer = (name: string, manaCost = "{0}", mv = 0): DeckCard => synthRow(name, "Artifact", manaCost, mv, "At the beginning of your end step, draw a card.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, trigger: { verbs: ["end-step"], subject: subj } });
/** "At the beginning of your upkeep, draw a card." as clause-run.test.ts's `upkeepDrawer`. */
export const upkeepDrawerRow = (name: string, manaCost = "{0}", mv = 0): DeckCard => synthRow(name, "Artifact", manaCost, mv, "At the beginning of your upkeep, draw a card.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, trigger: { verbs: ["upkeep"], subject: subj } });
/** The real Divination row ("Draw two cards.", {2}{U}) under another name and cost, the draw kept at two. */
export const divinationRow = (name: string, manaCost = "{2}{U}", mv = 3): DeckCard => renameRow(runRow("Divination"), name, manaCost, mv);
/** The real Rampant Growth row ("Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.") under another name and cost; `tapped: false` puts the land UNTAPPED: the unit's `put` state, the ability's `entersTapped`, the fetch mark's `tapped` cleared and " tapped" cut from the text. */
export const fetchSpellRow = (name: string, manaCost: string, mv: number, tapped = true): DeckCard => {
  const dc = searchRow("Rampant Growth");
  const t = dc.tags as any;
  renameRow(dc, name, manaCost, mv, tapped ? {} : { oracleText: (dc.card.oracleText as string).replace(" tapped", "") });
  if (!tapped) {
    for (const st of t.units[0].steps) delete st.state;
    for (const a of t.abilities) for (const e of a.emits ?? []) delete e.subject.entersTapped;
    t.landFetch = { ...t.landFetch, tapped: false };
  }
  return dc;
};
/** A free tutor to the hand: the real Gamble row ("Search your library for a card, put that card into your hand, discard a card at random, then shuffle.", {R}) under another name, at {0}. The found card is counted as available; the random discard does not lower the count. */
export const tutorRow = (name: string): DeckCard => renameRow(randomDiscardRow("Gamble"), name, "{0}", 0);
/** A hand tutor with no discard, shaped like the real Gamble row: its unit and abilities with the random-discard step and ability cut, "discard a card at random, " cut from the text, and the search filtered to `type` when given ("Search your library for an artifact card ..."). */
export const handTutorRow = (name: string, manaCost = "{0}", mv = 0, type?: string): DeckCard => {
  const dc = randomDiscardRow("Gamble");
  const t = dc.tags as any;
  t.units[0].steps = t.units[0].steps.filter((st: any) => st.op !== "discard");
  t.abilities = t.abilities.filter((a: any) => !(a.emits ?? []).some((e: any) => e.verb === "discard"));
  t.units[0].steps = t.units[0].steps.map((st: any) => (st.op === "shuffle" ? { ...st, abilities: [t.abilities.length - 1] } : st));
  if (type !== undefined) { t.abilities[0].effect.subject.type = type; t.abilities[0].emits[0].subject.type = type; }
  const text = (dc.card.oracleText as string).replace("discard a card at random, ", "");
  return renameRow(dc, name, manaCost, mv, { oracleText: type === undefined ? text : text.replace("for a card", `for an ${type} card`) });
};
