/** A TRIGGER ON "THIS OR ANOTHER" RUNS ON THE CLAUSE PATH (E5b-F7 T11, #1993). Real rows from Mongo at DERIVE 635, Strength of the Harvest at 641 (`__fixtures__/clause-union-cards.json`), oracle text as stored:
 *    Eidolon of Blossoms "Constellation — Whenever this creature or another enchantment you control enters, draw a card."
 *    Oran-Rief Survivalist "Whenever this creature or another Ally you control enters, you may put a +1/+1 counter on this creature."
 *  CR 603.2: the trigger fires when the card itself enters AND when another enchantment (the class) does; CR 603.2c: once for each event, so the card's own entering (an enchantment itself) fires it once, not twice; an object outside the class never fires it. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { unrunnable } from "./clause-exec.js";
import { createDispatcher } from "./dispatch.js";
import { trustedCard } from "./more-triggers.js";
import { EV_DIES, EV_ENTERS } from "./events.js";
import type { ClauseDef } from "./clauses.js";
import type { ObjectFacts } from "./object.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-union-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false, undefined, NOTHING_DIES).run as ClauseDef[];
/** The real row made a {0} permanent, so the plain step casts it for nothing; renamed so each copy tells apart. */
const free = (n: string, name: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, name, manaCost: "{0}", manaValue: 0 } as never; return dc; };
/** A {0} permanent with no clause of its own: the only thing it does is enter. */
const plain = (name: string, typeLine: string): DeckCard => ({ card: { id: name, name, oracleText: "", typeLine, keywords: [], layout: "normal", manaValue: 0, manaCost: "{0}", colors: [], power: null, toughness: null } as never, tags: null });
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));

describe("the real row is read and compiled", () => {
  test("Eidolon of Blossoms: the card is whole, one clause that listens to enters on the card itself AND on an enchantment we control", () => {
    const p = planCard(real("Eidolon of Blossoms"), false, undefined, NOTHING_DIES);
    expect(p.refusal).toBeUndefined();
    expect(p.run).toHaveLength(1);
    const d = p.run[0]! as ClauseDef;
    expect(d).toMatchObject({ kind: "triggered", listen: ["enters"], self: true, actor: "you", filter: { type: "enchantment", control: "you" } });
    expect(d.steps.map((s) => [s.op, s.amount])).toEqual([["draw", { fixed: 1 }]]);
    expect(unrunnable(d)).toBeUndefined();
  });
  test("Oran-Rief Survivalist: a union too, its counter goes on the source", () => {
    const d = runOf("Oran-Rief Survivalist")[0]!;
    expect(d).toMatchObject({ self: true, listen: ["enters"], filter: { subtype: "ally", control: "you" } });
    expect(d.steps[0]).toMatchObject({ op: "add-counter", object: "self" });
  });
  test("a unit whose trigger is not marked a union is not a union: the second subject refuses it", () => {
    const dc = real("Eidolon of Blossoms");
    delete (dc.tags!.units![0]!.trigger as { union?: true }).union;
    expect(planCard(dc, false, undefined, NOTHING_DIES).run).toEqual([]);
  });
});

describe("the dispatcher: the card itself, another object of the class, an object outside it", () => {
  const facts = (types: string[]): ObjectFacts => ({ isSelf: false, controller: "you", types, subtypes: [], supertypes: [], token: false, manaValue: 0, colors: [], tapped: false });
  const kinds = new Map<string, string[]>([["Eidolon", ["enchantment", "creature"]], ["Aura", ["enchantment"]], ["Elf", ["creature"]], ["Forest", ["land"]]]);
  const setup = (): { fired: string[]; disp: ReturnType<typeof createDispatcher<string>> } => {
    const fired: string[] = [];
    const disp = createDispatcher<string>({ facts: (c, isSelf) => ({ ...facts(kinds.get(c)!), isSelf }), fire: (_s, _k, c) => fired.push(c!) });
    disp.subscribe(runOf("Eidolon of Blossoms")[0]!, "Eidolon");
    return { fired, disp };
  };
  test("the card itself entering fires it, ONCE (it is an enchantment too: the self part and the class part are one event, CR 603.2c)", () => {
    const { fired, disp } = setup();
    disp.emit(EV_ENTERS, "Eidolon");
    expect(fired).toEqual(["Eidolon"]);
  });
  test("another enchantment entering fires it", () => {
    const { fired, disp } = setup();
    disp.emit(EV_ENTERS, "Aura");
    expect(fired).toEqual(["Aura"]);
  });
  test("a creature or a land that is no enchantment never fires it", () => {
    const { fired, disp } = setup();
    disp.emit(EV_ENTERS, "Elf");
    disp.emit(EV_ENTERS, "Forest");
    expect(fired).toEqual([]);
  });
  test("it listens to enters only: an enchantment dying fires nothing", () => {
    const { fired, disp } = setup();
    disp.emit(EV_DIES, "Eidolon");
    disp.emit(EV_DIES, "Aura");
    expect(fired).toEqual([]);
  });
  test("another copy's subscription hears the first copy: each subscription fires once per event", () => {
    const fired: string[] = [];
    const disp = createDispatcher<string>({ facts: (c, isSelf) => ({ ...facts(kinds.get(c)!), isSelf }), fire: (s, _k, c) => fired.push(`${s.card}<-${c}`) });
    disp.subscribe(runOf("Eidolon of Blossoms")[0]!, "Eidolon");
    disp.subscribe(runOf("Eidolon of Blossoms")[0]!, "Aura");
    disp.emit(EV_ENTERS, "Eidolon");
    expect(fired.sort()).toEqual(["Aura<-Eidolon", "Eidolon<-Eidolon"]);
  });
});

describe("in a simulated game", () => {
  const eidolon = (): DeckCard => free("Eidolon of Blossoms", "Free Eidolon");
  const deck = (): DeckCard[] => [eidolon(), ...Array.from({ length: 10 }, (_, i) => plain(`Free Aura ${i}`, "Enchantment")), ...Array.from({ length: 10 }, (_, i) => plain(`Free Elf ${i}`, "Creature — Elf")), ...forests(39)];
  interface Row { trial: number; turn: number; ev: string; kind: number; card: string; clause?: string; hand: number }
  const play = (): Row[] => {
    const rows: Row[] = [];
    const d = deck();
    simulateLegacy(d, { ...answerNames(d), trials: 80, turns: 6, seed: 7, holdUp: 0, mulligan: false, forceName: "Free Eidolon", forceTurn: 1, cardsAvailable: "perGame",
      clauseTrace: (e: Row & { event: number }) => { rows.push({ trial: e.trial, turn: e.turn, ev: e.kind as never, kind: e.event, card: e.card, clause: e.clause, hand: e.hand }); } } as unknown as LegacyOptions);
    return rows;
  };
  const rows = play();
  const fires = (t: number, card: string): number => rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Free Eidolon#1" && r.card === card).length;
  const trials = [...new Set(rows.map((r) => r.trial))];
  test("its own entering fires it exactly once, and the draw is one card", () => {
    let n = 0;
    for (const t of trials) {
      const entered = rows.filter((r) => r.trial === t && r.ev === "emit" && r.kind === EV_ENTERS && r.card === "Free Eidolon").length;
      if (entered === 0) continue;
      n++;
      expect(fires(t, "Free Eidolon"), `trial ${t}`).toBe(entered);
    }
    expect(n, "games in which Eidolon entered").toBeGreaterThan(50);
  });
  test("an enchantment that enters after it fires it, once for each; a creature that is no enchantment never does", () => {
    let after = 0;
    for (const t of trials) {
      let in_ = false;
      let seenAfter = 0;
      for (const r of rows) {
        if (r.trial !== t || r.ev !== "emit" || r.kind !== EV_ENTERS) continue;
        if (r.card === "Free Eidolon") in_ = true;
        else if (r.card.startsWith("Free Aura") && in_) seenAfter++;
      }
      const auraFires = rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Free Eidolon#1" && r.card.startsWith("Free Aura")).length;
      expect(auraFires, `trial ${t}: each Aura that entered after Eidolon fires it once`).toBe(seenAfter);
      after += seenAfter;
      expect(rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Free Eidolon#1" && r.card.startsWith("Free Elf")).length, `trial ${t}: an Elf`).toBe(0);
    }
    expect(after, "Auras that entered after Eidolon").toBeGreaterThan(20);
  });
  test("each firing draws a card", () => {
    let drawn = 0;
    for (const t of trials) {
      const fired = rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Free Eidolon#1").length;
      const draws = rows.filter((r) => r.trial === t && r.ev === "step" && r.clause === "Free Eidolon#1" && r.card === "draw").length;
      expect(draws, `trial ${t}`).toBe(fired);
      drawn += draws;
    }
    expect(drawn).toBeGreaterThan(80);
  });
});

describe("a card with a land on its back (#2085)", () => {
  const HAVEN = "Strength of the Harvest // Haven of the Harvest";
  test("Strength of the Harvest played as Haven of the Harvest is a land, no Aura: Eidolon of Blossoms does not draw for it, and draws for the enchantments", () => {
    const eidolon = real("Eidolon of Blossoms");
    // A plain header: the stored row itself, not one read as trusted.
    expect(trustedCard(eidolon)).toBe(eidolon);
    const d = [...Array.from({ length: 8 }, () => free("Eidolon of Blossoms", "Free Eidolon")), ...Array.from({ length: 8 }, () => plain("Free Rite", "Enchantment")), ...Array.from({ length: 20 }, () => real(HAVEN)), ...forests(10)];
    const entered: string[] = [], heard: string[] = [], out = new Set<number>();
    let after = 0;
    simulateLegacy(d, { ...answerNames(d), trials: 80, turns: 6, seed: 7, holdUp: 0, mulligan: false,
      clauseTrace: (e) => {
        if (e.kind === "emit" && e.event === EV_ENTERS) { entered.push(e.card); if (e.card === "Free Eidolon") out.add(e.trial); else if (e.card === HAVEN && out.has(e.trial)) after++; }
        if (e.kind === "fire" && e.clause === "Free Eidolon#1") heard.push(e.card);
      } } as LegacyOptions);
    expect(new Set(entered)).toEqual(new Set(["Forest", "Free Eidolon", "Free Rite", HAVEN]));
    expect(after, "Havens that entered with an Eidolon out").toBeGreaterThan(50);
    expect(new Set(heard)).toEqual(new Set(["Free Eidolon", "Free Rite"]));
  });
});

describe("the not-run report", () => {
  test("Eidolon's union clause is run: no not-run row", () => {
    const rows = (): { clause: number; reason: string }[] => {
      const d = [real("Eidolon of Blossoms"), ...forests(59)];
      const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true } as LegacyOptions);
      return r.unhandled!.filter((u) => u.card === "Eidolon of Blossoms" && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
    };
    expect(rows()).toEqual([]);
  });
});
