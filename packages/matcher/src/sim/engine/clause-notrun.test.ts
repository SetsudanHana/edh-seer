/** THE NOT-RUN LIST BY CLAUSE ID, A STRICT FLAG-ON PATH, AND COMMANDERS' CLAUSES (E5b T4, #1993). Real rows from Mongo at DERIVE 622 (`__fixtures__/clause-notrun-cards.json`), oracle text as stored:
 *    Staff of Nin        "At the beginning of your upkeep, draw a card. / {T}: This artifact deals 1 damage to any target."  (its second clause does not read: the card is not whole)
 *    Phyrexian Arena     "At the beginning of your upkeep, you draw a card and lose 1 life."
 *    Farseek             "Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle."
 *    Gallifrey Council Chamber  "When Gallifrey Council Chamber enters, surveil 1. / {T}: Add {C}. / {T}: Add one mana of any color. Spend this mana only to cast a Time Lord or Alien spell ..."  (two add-mana clauses)
 *    Coveted Jewel       "When this artifact enters, draw three cards. / {T}: Add three mana of any one color. / Whenever one or more creatures an opponent controls attack you and aren't blocked, that player draws three cards ..."  (two draw clauses)
 *    Benefactor's Draught "Untap all creatures. Until end of turn, whenever a creature an opponent controls blocks, draw a card. / Draw a card."
 *    Instant Ramen       "Flash / When this artifact enters, draw a card. / {2}, {T}, Sacrifice this artifact: You gain 3 life."
 *    Sakura-Tribe Elder  "Sacrifice this creature: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle."
 *  None of #1985's ten commanders is run whole at DERIVE 622 (`CMD_1985` below says why, by name), so a commander's clauses are tested on SYNTHETIC cards shaped like the real rows (named after what they do, spec 6.4). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { canonicalDeck, simulatePair } from "../entry.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard, WHOLE_CARD } from "./clause-plan.js";
import { joinUnhandled, keptVerbsOf, NO_HANDLER, rowsOf } from "./unhandled.js";
import { compileDefs } from "./compile.js";
import { EV_CAST, EV_ENTERS, EV_LEAVES, EV_SACRIFICE, EV_UPKEEP } from "./events.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-notrun-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const runFx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const rulingsFx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-rulings-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { const f = fx[n] ?? runFx[n] ?? rulingsFx[n]; if (!f) throw new Error(`no fixture ${n}`); return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard; };
const gold = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`goldfish fixture has no ${n}`); return structuredClone(c); };
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));
const free = (dc: DeckCard): DeckCard => { dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
const subj = { control: "you", token: null };
/** A synthetic one-clause card on a real row's tags, its unit and ability replaced. */
function synth(name: string, typeLine: string, manaCost: string, mv: number, text: string, unit: Record<string, unknown>, ability: Record<string, unknown>): DeckCard {
  const dc = real("Phyrexian Arena");
  dc.card = { ...dc.card, name, typeLine, manaCost, manaValue: mv, oracleText: text, keywords: [], ...(typeLine.includes("Creature") ? { power: "2", toughness: "2" } : {}) } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, ...unit }];
  (dc.tags as any).abilities = [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", ...ability }];
  return dc;
}
const drawAb = { kind: "triggered", effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] };
const trig = (verb: string): Record<string, unknown> => ({ trigger: { verbs: [verb], subject: subj } });
/** A commander that draws. ETB: "When this creature enters, draw a card." Upkeep: "At the beginning of your upkeep, draw a card." Both cost {1}{G}, a legendary creature. */
const cmdEtb = (name = "Cmd Etb Drawer"): DeckCard => synth(name, "Legendary Creature — Test", "{1}{G}", 2, "When this creature enters, draw a card.", { kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("enters") });
const cmdUpkeep = (name = "Cmd Upkeep Drawer"): DeckCard => synth(name, "Legendary Creature — Test", "{1}{G}", 2, "At the beginning of your upkeep, draw a card.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("upkeep") });
/** "Sacrifice a creature." {1} sorcery: with a commander the only creature, the commander is what goes. */
const sacCreature = (i: number): DeckCard => synth(`Sac Creature ${i}`, "Sorcery", "{1}", 1, "Sacrifice a creature.", { kind: "spell", steps: [{ op: "sacrifice", abilities: [0] }] }, { kind: "spell", effect: { kind: "", subject: { ...subj, type: "creature" } }, emits: [{ verb: "sacrifice", subject: { ...subj, type: "creature" } }] });

interface Row { src: "clause"; ev: string; kind: number; card: string; clause?: string; hand: number; trial: number; turn: number }
const run = (d: DeckCard[], force: string | undefined, o: Partial<LegacyOptions> = {}): { rows: Row[]; res: ReturnType<typeof simulateLegacy> } => {
  const rows: Row[] = [];
  const res = simulateLegacy(d, { ...answerNames(d), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, ...(force ? { forceName: force, forceTurn: 1 } : {}), cardsAvailable: "perGame", clauses: true, ...o,
    clauseTrace: (e: { kind: string; event: number; card: string; hand: number; trial: number; turn: number; clause?: string }) => { rows.push({ src: "clause", ev: e.kind, kind: e.event, card: e.card, hand: e.hand, trial: e.trial, turn: e.turn, clause: e.clause }); },
  } as LegacyOptions);
  return { rows, res };
};
const fires = (rows: Row[], clause: string): Row[] => rows.filter((r) => r.ev === "fire" && r.clause === clause);
const avail = (res: ReturnType<typeof simulateLegacy>, turn: number): number[] => res.cardsAvailableGames![turn - 1]!;
/** The report's rows for a deck of one card under the flag (or not). Sixty cards; every other card a Forest. */
const report = (card: DeckCard, clauses: boolean, extra: Partial<LegacyOptions> = {}): { unhandled: { clause: number; reason: string }[]; needsOpponents: { clause: number; reason: string }[] } => {
  const d = [card, ...forests(59)];
  const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true, ...(clauses ? { clauses: true } : {}), ...extra } as LegacyOptions);
  return { unhandled: r.unhandled!.filter((u) => u.card === card.card.name && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason })), needsOpponents: r.needsOpponents!.filter((u) => u.card === card.card.name).map((u) => ({ clause: u.clause, reason: u.reason })) };
};

describe("STRICT: under the flag a card's draw, search and put happen only through the clause engine", () => {
  test("Staff of Nin (real row, {0}) is not run whole (its {T} damage clause does not read): flag on it draws nothing, flag off it draws every upkeep", () => {
    const staff = free(real("Staff of Nin"));
    expect(planCard(staff, false).run, "the card is not whole").toEqual([]);
    const d = [staff, ...forests(59)];
    const on = run(d, "Staff of Nin"), off = run(d, "Staff of Nin", { clauses: false });
    expect(on.rows.filter((r) => r.ev === "fire")).toEqual([]);
    for (let T = 1; T <= 6; T++) expect(new Set(avail(on.res, T)), `on T${T}`).toEqual(new Set([7 + T]));
    for (let T = 2; T <= 6; T++) expect(new Set(avail(off.res, T)), `off T${T}`).toEqual(new Set([7 + T + (T - 1)]));
  });

  test("Phyrexian Arena (real row, whole): the clause draws once an upkeep, and today's extractor does not draw beside it", () => {
    const arena = free(real("Phyrexian Arena"));
    const { res, rows } = run([arena, ...forests(59)], "Phyrexian Arena");
    expect(fires(rows, "Phyrexian Arena#1").length).toBe(40 * 5);
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + (T - 1)]));
  });

  test("Farseek (real row, {0}) whose unit does not read: flag on it fetches no land, flag off it does (lands on the board at T1: one drop and the fetched land)", () => {
    const seek = free(real("Farseek"));
    const broken = structuredClone(seek); (broken.tags as any).units[0].read = { complete: false, unread: ["filter: test"] };
    const lands = (r: ReturnType<typeof simulateLegacy>, o: Partial<LegacyOptions>): Set<number> => { const s = new Set<number>(); const d = [broken, ...Array.from({ length: 30 }, () => gold("Island")), ...forests(29)]; simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 2, seed: 5, holdUp: 0, mulligan: false, forceName: "Farseek", forceTurn: 1, ...o, observe: (v: { turn: number; landsOnBoard: number }) => { if (v.turn === 1) s.add(v.landsOnBoard); } } as LegacyOptions); void r; return s; };
    const off = lands(undefined as never, {}), on = lands(undefined as never, { clauses: true });
    expect([...off]).toEqual([2]);
    expect([...on]).toEqual([1]);
  });

  test("compileDefs under the flag reads no draw, tutor or land-to-hand extractor: Phyrexian Arena's def carries no trigger, Farseek's none and a tutor's none", () => {
    const cards = [real("Phyrexian Arena"), real("Farseek"), gold("Kodama's Reach")];
    const mk = (clauses: boolean): ReturnType<typeof compileDefs<number>> => compileDefs(cards, cards.map((_, i) => i), false, { gateDeck: cards, cheapest: 0, vanillaUnread: true, landColours: undefined }, { cards: [], slots: [] }, { stripDraws: false, clauses, isAccelerant: () => false });
    const off = mk(false), on = mk(true);
    expect(off.of.get(0)!.triggers.length, "flag off: the extractor reads Arena's upkeep draw").toBe(1);
    expect(on.of.get(0)!.triggers).toEqual([]);
    expect(on.of.get(2)!.onResolve.filter((e) => e.kind === "search-hand"), "Kodama's Reach to-hand").toEqual([]);
    expect(off.of.get(2)!.onResolve.some((e) => e.kind === "search-hand")).toBe(true);
    expect(on.drawBound(10)).toBe(0);
  });
});

describe("THE NOT-RUN LIST BY CLAUSE ID (flag on); flag off keeps today's join", () => {
  test("two add-mana clauses, one read and one not: Gallifrey Council Chamber (real). Flag on: its ETB surveil RUNS (handled), the plain mana line is the mana path's, and exactly the unread second mana line is a row, with its reading reason", () => {
    const g = real("Gallifrey Council Chamber");
    const on = report(g, true);
    expect(on.unhandled.map((u) => u.clause)).toEqual([3]);
    expect(on.unhandled[0]!.reason).toBe((g.tags as any).units.find((u: any) => u.clause === 3).read.unread[0]);
    // Flag off: today's join, unchanged: the surveil has no def verb (a row), the unread mana line is a row.
    const off = report(g, false);
    expect(off.unhandled).toEqual([{ clause: 1, reason: NO_HANDLER }, { clause: 3, reason: on.unhandled[0]!.reason }]);
  });

  test("two draw clauses, one of them an opponent's trigger: Coveted Jewel (real). Flag on (R3, owner 2026-12-18): the ETB draw is handled, the attack trigger is a needs-opponents row (it never fires in a goldfish) and refuses nothing, the mana line is the mana path's; flag off, the join shows only the unread one", () => {
    const j = free(real("Coveted Jewel"));
    const reading = (j.tags as any).units.find((u: any) => u.clause === 3).read.unread[0];
    const on = report(j, true);
    expect(on.unhandled).toEqual([]);
    expect(on.needsOpponents.map((r) => r.clause)).toEqual([3]);
    expect(planCard(j, false).run.map((d) => d.id)).toEqual(["Coveted Jewel#1"]);
    expect(report(j, false).unhandled).toEqual([{ clause: 3, reason: reading }]);
  });

  test("the whole-card reason: Benefactor's Draught (real): the runnable 'Draw a card.' is refused for its sibling, and the sibling shows its own reason", () => {
    const b = real("Benefactor's Draught");
    const own = (b.tags as any).units.find((u: any) => u.clause === 1).read.unread[0];
    const p = planCard(b, false);
    expect(p.reasons.get(2)).toBe(`${WHOLE_CARD}${own}`);
    expect(report(b, true).unhandled).toEqual([{ clause: 1, reason: own }, { clause: 2, reason: `${WHOLE_CARD}${own}` }]);
  });

  test("a compiled clause the executor cannot run keeps the unrunnable reason: an activated draw (Spectral Sailor's {3}{U}: Draw a card) is `kind: activated`, a row on, handled off", () => {
    const e = real("Spectral Sailor");
    expect(report(e, true).unhandled).toEqual([{ clause: 3, reason: "kind: activated" }]);
    expect(report(e, false).unhandled).toEqual([]);
  });
  test("O1 (interim until CF3): Sakura-Tribe Elder's activated search is run by the old fetch branch, so it is no row on or off", () => {
    const e = real("Sakura-Tribe Elder");
    expect(report(e, true).unhandled).toEqual([]);
    expect(report(e, false).unhandled).toEqual([]);
  });

  test("the reason order: the reading reason comes before the plan's, the plan's `unrunnable` before the compile skip before `whole-card`", () => {
    const ramen = real("Instant Ramen");
    const p = planCard(ramen, false);
    // clause 3 is skipped (a sacrifice cost); clause 2 runs alone but its sibling does not.
    expect([...p.reasons]).toEqual(expect.arrayContaining([[3, "action: pay sacrifice"], [2, `${WHOLE_CARD}action: pay sacrifice`]]));
    expect(p.run).toEqual([]);
  });

  test("kept paths stay handled: a fetchland's activation, Sol Ring's mana and a land's own enters-tapped clause are no row under the flag", () => {
    for (const n of ["Evolving Wilds", "Sol Ring"]) expect(report(gold(n), true).unhandled, n).toEqual([]);
    // Temple of Deceit (real): "This land enters tapped." is E4a's (CF1 reads it `unit: no step`), so it refuses nothing and its scry runs (whole card).
    expect(planCard(real("Temple of Deceit"), false, "tapped").run.map((d) => d.id)).toEqual(["Temple of Deceit#2"]);
    expect(report(real("Temple of Deceit"), true).unhandled).toEqual([]);
    const def = (verbs: string[]): ReadonlySet<string> => new Set(verbs);
    expect(def([...keptVerbsOf({ manaAbilities: [], triggers: [], triggeredMana: [], statics: [], replacements: [], activated: [], searchNames: new Set(["Forest"]), onResolve: [{ kind: "draw", amount: 1 }], perm: null, creature: null, startsInCommand: false, sba: 0, sbaExempt: false } as never, false)]).size, "a nonland fetch's searchNames and a draw are not kept verbs").toBe(0);
  });

  test("flag off, rowsOf with no plan is today's join (the old API is untouched)", () => {
    const j = real("Coveted Jewel");
    expect(rowsOf(j, new Set(["draw", "add-mana"])).unhandled.map((r) => r.clause).filter((c) => c >= 0)).toEqual([3]);
  });

  test("the report is a function of the DeckCards and the compiled defs: the build's path and the Worker's path (the same DeckCards, JSON round-tripped as the shards ship them) give the same flag-on rows, for a real deck and whatever the trial count", () => {
    const cards = [real("Gallifrey Council Chamber"), free(real("Coveted Jewel")), real("Benefactor's Draught"), real("Sakura-Tribe Elder"), free(real("Phyrexian Arena")), gold("Evolving Wilds"), gold("Sol Ring"), ...forests(40)];
    const cmd = [cmdEtb()];
    const viaEntry = (lib: readonly DeckCard[], commanders: readonly DeckCard[], trials: number): unknown => { const c = canonicalDeck(commanders, lib); const h = answerNames([...c.commanders, ...c.library]); const p = simulatePair(c.commanders, c.library, { trials, turns: 4, answers: h.answers, protection: h.protection, reportUnhandled: true, clauses: true }); return { g: [p.greedy.unhandled, p.greedy.needsOpponents], h: [p.holdUp.unhandled, p.holdUp.needsOpponents] }; };
    const a = viaEntry(cards, cmd, 6), b = viaEntry(JSON.parse(JSON.stringify(cards)), JSON.parse(JSON.stringify(cmd)), 3);
    expect(b).toEqual(a);
    expect(JSON.stringify(a)).toContain("whole-card");
    // The flag off is the entry's default: no `clauses` key, no `whole-card` anywhere.
    const c = canonicalDeck(cmd, cards);
    const off = simulatePair(c.commanders, c.library, { trials: 3, turns: 4, answers: new Set(), protection: new Set(), reportUnhandled: true });
    expect(JSON.stringify(off.greedy.unhandled)).not.toContain("whole-card");
  });

  test("joinUnhandled with the flag takes the commander's plan: a commander's ETB draw is handled on, a row (no def verb) off", () => {
    const d = [cmdEtb(), ...forests(59)];
    const row = (clauses: boolean): number[] => { const r = simulateLegacy(d.slice(1), { ...answerNames(d), trials: 2, turns: 2, seed: 1, holdUp: 0, reportUnhandled: true, alsoPrice: [d[0]!], ...(clauses ? { clauses: true } : {}) } as LegacyOptions); return r.unhandled!.filter((u) => u.card === "Cmd Etb Drawer").map((u) => u.clause); };
    expect(row(false)).toEqual([1]);
    expect(row(true)).toEqual([]);
    expect(typeof joinUnhandled).toBe("function");
  });
});

describe("COMMANDERS' CLAUSES (#1985)", () => {
  const CMD_1985 = ["Braids, Arisen Nightmare", "Dr. Eggman", "Hidetsugu and Kairi", "Lynde, Cheerful Tormentor", "Yuma, Proud Protector", "Commander Spock", "Davros, Dalek Creator", "Y'shtola, Night's Blessed", "Kynaios and Tiro of Meletis", "Wilhelt, the Rotcleaver"];
  // The ten commanders' stored rows (units and abilities as the tagger derived them at DERIVE 622): none runs whole, and the plan says which clause refuses and why.
  const WHY: Record<string, [number, string]> = { "Braids, Arisen Nightmare": [1, "link: may"], "Dr. Eggman": [2, "link: may"], "Hidetsugu and Kairi": [2, "zone: library"], "Lynde, Cheerful Tormentor": [2, "cond: trigger"], "Yuma, Proud Protector": [1, "link: for-each"],
    "Commander Spock": [1, "cond: if"], "Davros, Dalek Creator": [2, "link: may"], "Y'shtola, Night's Blessed": [2, "cond: if"], "Kynaios and Tiro of Meletis": [1, "bundle: duplicate step"], "Wilhelt, the Rotcleaver": [1, "cond: if"] };
  test("each of the ten commanders of #1985 (stored rows): the plan runs nothing, and the clause that refuses it carries the expected reason", () => {
    expect(CMD_1985.length).toBe(10);
    for (const n of CMD_1985) {
      const p = planCard(real(n), true);
      expect(p.run, n).toEqual([]);
      expect(p.reasons.get(WHY[n]![0]), n).toBe(WHY[n]![1]);
    }
  });

  test("SYN-CMD-DRAW: a commander with an ETB draw draws after it is cast and not before; its spell clauses do not apply", () => {
    const cmd = cmdEtb();
    expect(planCard(cmd, true).run.map((d) => d.id)).toEqual(["Cmd Etb Drawer#1"]);
    const d = [...forests(60)];
    const { rows } = run(d, undefined, { trials: 60, turns: 6, alsoPrice: [cmd] });
    const cast = new Map<number, number>();
    for (const r of rows) if (r.ev === "emit" && r.kind === EV_CAST && r.card === "Cmd Etb Drawer" && !cast.has(r.trial)) cast.set(r.trial, r.turn);
    const f = fires(rows, "Cmd Etb Drawer#1");
    expect(cast.size, "the commander is cast in many games").toBeGreaterThan(30);
    expect(f.length, "it draws once per cast").toBe([...cast.keys()].length);
    for (const r of f) { expect(cast.has(r.trial), `trial ${r.trial}: a draw with no cast`).toBe(true); expect(r.turn, `trial ${r.trial}`).toBeGreaterThanOrEqual(cast.get(r.trial)!); }
    // Each draw is a card: cards available at the cast turn are the plain 7 + T plus the one.
    const first = rows.find((r) => r.ev === "emit" && r.kind === EV_ENTERS && r.card === "Cmd Etb Drawer")!;
    expect(first).toBeDefined();
    // Not before: the first fire of a trial comes after that trial's cast event.
    for (const t of cast.keys()) { const at = rows.findIndex((r) => r.trial === t && r.ev === "emit" && r.kind === EV_CAST && r.card === "Cmd Etb Drawer"); const fi = rows.findIndex((r) => r.trial === t && r.ev === "fire" && r.clause === "Cmd Etb Drawer#1"); expect(fi, `trial ${t}`).toBeGreaterThan(at); }
  });

  test("SYN-CMD-DRAW (upkeep): a commander's upkeep draw fires at every upkeep from the turn after it is cast, and never before", () => {
    const cmd = cmdUpkeep();
    const { rows } = run(forests(60), undefined, { trials: 60, turns: 6, alsoPrice: [cmd] });
    let n = 0;
    for (const t of new Set(rows.map((r) => r.trial))) {
      const c = rows.find((r) => r.trial === t && r.ev === "emit" && r.kind === EV_CAST && r.card === "Cmd Upkeep Drawer");
      const f = rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Cmd Upkeep Drawer#1").map((r) => r.turn);
      if (c === undefined) { expect(f, `trial ${t}: no cast, no draw`).toEqual([]); continue; }
      expect(f, `trial ${t}`).toEqual(Array.from({ length: 6 - c.turn }, (_, k) => c.turn + 1 + k));
      n++;
    }
    expect(n).toBeGreaterThan(30);
    expect(rows.some((r) => r.ev === "emit" && r.kind === EV_UPKEEP)).toBe(true);
  });

  test("a commander that leaves is unsubscribed, returns to the command zone and is subscribed again when cast again", () => {
    const cmd = cmdEtb();
    const d = [...Array.from({ length: 20 }, (_, i) => sacCreature(i)), ...forests(40)];
    const { rows } = run(d, undefined, { trials: 200, turns: 10, alsoPrice: [cmd] });
    let again = 0;
    for (const t of new Set(rows.map((r) => r.trial))) {
      const e = rows.filter((r) => r.trial === t);
      const sac = e.findIndex((r) => r.ev === "emit" && r.kind === EV_SACRIFICE && r.card === "Cmd Etb Drawer");
      if (sac < 0) continue;
      const casts = (a: number, b: number): number => e.slice(a, b).filter((r) => r.ev === "emit" && r.kind === EV_CAST && r.card === "Cmd Etb Drawer").length;
      const fire = (a: number, b: number): number => e.slice(a, b).filter((r) => r.ev === "fire" && r.clause === "Cmd Etb Drawer#1").length;
      // One cast and one draw before the sacrifice; after it the clause is gone until the next cast, and each cast draws once.
      expect(casts(0, sac)).toBe(1);
      expect(fire(0, sac)).toBe(1);
      const left = e.findIndex((r, i) => i > sac && r.ev === "emit" && r.kind === EV_LEAVES && r.card === "Cmd Etb Drawer");
      expect(left, `trial ${t}: it left`).toBeGreaterThan(sac);
      const next = e.findIndex((r, i) => i > left && r.ev === "emit" && r.kind === EV_CAST && r.card === "Cmd Etb Drawer");
      expect(fire(left, next < 0 ? e.length : next), `trial ${t}: no fire while it is out of the battlefield`).toBe(0);
      // Exactly one draw per cast after it left: a second subscription on the recast would draw twice.
      expect(fire(left, e.length), `trial ${t}: one draw per recast`).toBe(casts(left, e.length));
      if (next >= 0) again++;
    }
    expect(again, "games where it was sacrificed and cast again").toBeGreaterThan(5);
  });
});

describe("FIX ROUND 1", () => {
  /** The game-turns, at the point the turn's draw and accelerant steps are over and the plain step has not begun (`observe`), at which a card named `name` is still in the hand and `mana` or more is untapped. Either flag. */
  const stillInHand = (d: DeckCard[], name: string, mana: number, o: Partial<LegacyOptions>): number => {
    let n = 0;
    simulateLegacy(d, { ...answerNames(d), trials: 1500, turns: 5, seed: 5, holdUp: 0, mulligan: false, cardsAvailable: "perGame", ...o, observe: (v: { hand: { name: string }[]; made: number }) => { if (v.made >= mana && v.hand.some((c) => c.name === name)) n++; } } as unknown as LegacyOptions);
    return n;
  };

  test("1. Search for Tomorrow (real row; its Suspend clause does not read, so the plan does not run it): flag on it loses its land-fetch accelerant mark (it waits for the plain step); flag off it is still an accelerant, cast in the accelerant step whenever it is affordable", () => {
    const sft = real("Search for Tomorrow");
    expect(planCard(sft, false).run).toEqual([]);
    const d = [sft, ...forests(59)];
    expect(stillInHand(d, "Search for Tomorrow", 3, { clauses: false }), "flag off: cast as soon as 3 mana are up").toBe(0);
    expect(stillInHand(d, "Search for Tomorrow", 3, { clauses: true }), "flag on: left for the plain step").toBeGreaterThan(0);
    // The control: a whole fetch (Farseek, real row, {0}) keeps its mark flag on: the clause engine does the search.
    const seek = free(real("Farseek"));
    expect(planCard(seek, false).run.length).toBeGreaterThan(0);
    expect(stillInHand([seek, ...Array.from({ length: 20 }, () => gold("Island")), ...forests(39)], "Farseek", 0, { clauses: true }), "a run fetch is still an accelerant").toBe(0);
  });

  test("2. the draw marker follows drawOf's net: Faithless Looting (real row, {0}, a net-zero loot) is a plain spell flag on as flag off; a pure draw ({0} Divination) is a draw card, cast before the plain step", () => {
    const loot = free(real("Faithless Looting")), div = free(real("Divination"));
    expect(planCard(loot, false).run.length, "Faithless Looting runs whole").toBeGreaterThan(0);
    const d = [...Array.from({ length: 8 }, () => structuredClone(loot)), ...Array.from({ length: 8 }, () => structuredClone(div)), ...forests(44)];
    expect(stillInHand(d, "Faithless Looting", 0, { clauses: false }), "flag off: a loot waits for the plain step").toBeGreaterThan(0);
    expect(stillInHand(d, "Faithless Looting", 0, { clauses: true }), "flag on: so does it").toBeGreaterThan(0);
    expect(stillInHand(d, "Divination", 0, { clauses: false })).toBe(0);
    expect(stillInHand(d, "Divination", 0, { clauses: true }), "a pure draw is cast first").toBe(0);
  });

  test("4. a card with a complete draw clause and a segment that has no unit runs nothing; the segment has its own reason and the draw clause says `whole-card:`; a card-level `derive:` row refuses the card too", () => {
    const arena = free(real("Phyrexian Arena"));
    arena.card = { ...arena.card, oracleText: `${arena.card.oracleText}\nThis spell does something no unit reads.` } as never;
    const p = planCard(arena, false);
    expect(p.run).toEqual([]);
    expect(p.reasons.get(2)).toBe("unit: no unit");
    expect(p.reasons.get(1)).toBe(`${WHOLE_CARD}unit: no unit`);
    const d = [arena, ...forests(59)];
    expect(run(d, "Phyrexian Arena").rows.filter((r) => r.ev === "fire")).toEqual([]);
    expect(report(arena, true).unhandled).toEqual([{ clause: 1, reason: `${WHOLE_CARD}unit: no unit` }, { clause: 2, reason: "unit: no unit" }]);
    const card = free(real("Phyrexian Arena"));
    (card.tags as any).units = [{ clause: 0, kind: "static", steps: [], read: { complete: false, unread: ["derive: unknownTriggers"] } }, ...(card.tags as any).units];
    const q = planCard(card, false);
    expect(q.run).toEqual([]);
    expect(q.reasons.get(1)).toBe(`${WHOLE_CARD}derive: unknownTriggers`);
  });
});
