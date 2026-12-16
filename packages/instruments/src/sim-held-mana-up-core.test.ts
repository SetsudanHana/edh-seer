import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, huCheck, identityViolations, summarise, type DeckInputs } from "./sim-held-mana-up-core.js";
import { TURNS as HORIZON } from "./sim-held-mana-up-core.js";

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: unknown = null): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: tags as never,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const removal = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] };
const deck: DeckInputs = {
  id: "syn", commanders: [card("Cmd 4", "Legendary Creature — Cat", 4, "{4}")],
  library: [...many(37, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(8, (i) => card(`Answer 2 ${i}`, "Instant", 2, "{2}", removal)), ...many(30, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}")), ...many(24, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))],
};

/** A fabricated run of `n` games and one turn. */
const run = (o: { fa: number[]; na: number[]; ia: number[]; codes?: number[]; bits?: number[]; kept?: number[] }): Parameters<typeof identityViolations>[0] => {
  const n = o.fa.length, zeros = Array<number>(n).fill(0);
  const hist = (xs: number[]): number[] => { const h: number[] = []; for (const x of xs) h[x] = (h[x] ?? 0) + 1; return Array.from(h, (c) => c ?? 0); };
  return {
    heldManaUp: { answer: [o.fa.reduce((s, x) => s + x, 0)], protection: [0], answerCount: [hist(o.na)], protectionCount: [hist(zeros)] },
    heldManaUpGames: { answer: [o.fa], protection: [zeros], answerCount: [o.na], protectionCount: [zeros], answerInHand: [o.ia], protectionInHand: [zeros], standingKept: [o.kept ?? zeros] },
    doNothingGames: [o.codes ?? zeros], doNothingHeld: [o.bits ?? zeros],
  } as never;
};

describe("identityViolations", () => {
  test("a consistent run has none", () => {
    expect(identityViolations(run({ fa: [1, 0, 1], na: [2, 0, 1], ia: [3, 1, 1], codes: [2, 1, 0], bits: [5, 0, 0] }), 3, 1).violations).toBe(0);
  });
  test("a flag with no card in hand, a count without its flag, a count above the hand", () => {
    expect(identityViolations(run({ fa: [1], na: [1], ia: [0] }), 1, 1).first).toContain("no answer in hand");
    expect(identityViolations(run({ fa: [0], na: [1], ia: [1] }), 1, 1).first).toContain("answer count 1 and flag 0");
    expect(identityViolations(run({ fa: [1], na: [3], ia: [2] }), 1, 1).first).toContain("above in hand");
  });
  test("series (b): nothing payable at open, or an answer payable at open and not held with mana up", () => {
    expect(identityViolations(run({ fa: [0], na: [0], ia: [1], codes: [2], bits: [0] }), 1, 1).first).toContain("nothing held payable at open");
    // the payable answer was cut (not kept): not a violation; kept and not counted: a violation, even if ANOTHER (unpayable) answer was cut
    expect(identityViolations(run({ fa: [0], na: [0], ia: [0], codes: [2], bits: [5], kept: [0] }), 1, 1).violations).toBe(0);
    expect(identityViolations(run({ fa: [0], na: [0], ia: [2], codes: [2], bits: [5], kept: [1] }), 1, 1).first).toContain("survived the cleanup");
    // payable at open on landfall mana only (bit 1 without bit 4): not a violation
    expect(identityViolations(run({ fa: [0], na: [0], ia: [1], codes: [2], bits: [1] }), 1, 1).violations).toBe(0);
  });
  test("a histogram that is not the games' is caught", () => {
    const r = run({ fa: [1, 0], na: [1, 0], ia: [1, 0] });
    r.heldManaUp!.answer = [2];
    expect(identityViolations(r, 2, 1).first).toContain("are not the games'");
  });
});

describe("huCheck on a real small deck, both arms", () => {
  test.each(ARMS)("$name: 200 games, T1-T10, no violation; the report carries the series", (arm) => {
    const r = huCheck(deck, arm, 200, 10);
    expect(r.violations).toBe(0);
    expect(r.gameTurns).toBe(2000);
    expect(r.answer).toHaveLength(10);
    expect(r.answer.some((n) => n > 0)).toBe(true);
  });
  test("summarise: a violation fails the gate, an empty run fails, and the context lines name T4 and T8", () => {
    const ok = [huCheck(deck, ARMS[0], 100, 10), huCheck(deck, ARMS[1], 100, 10)];
    const s = summarise(ok);
    expect(s.ok).toBe(true);
    expect(s.context.map((c) => `${c.arm} T${c.turn}`)).toEqual(["greedy T4", "greedy T8", "holdUp T4", "holdUp T8"]);
    expect(summarise([{ ...ok[0]!, violations: 1, firstViolation: "x" }]).ok).toBe(false);
    expect(summarise([]).ok).toBe(false);
  });
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-held-mana-up runs T1-T10", () => { expect(HORIZON).toBe(10); });
