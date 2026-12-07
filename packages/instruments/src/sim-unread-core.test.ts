import { describe, expect, test } from "vitest";
import { ARMS, SOL_RING_TEXT, summariseUnread, synCheck, synU, synViolations, unreadCheck, type UnreadReport } from "./sim-unread-core.js";

describe("SYN-U", () => {
  test("the deck is the spec's 99: 36 read Forests, one unread Forest-typed land, one unread Sol Ring with its printed text, 61 Vanilla 3", () => {
    const d = synU();
    expect(d.library).toHaveLength(99);
    expect(d.library.filter((c) => c.tags === null).map((c) => c.card.name)).toEqual(["Unread Forest", "Sol Ring", ...Array.from({ length: 61 }, (_, i) => `Vanilla 3 ${i}`)]);
    expect(d.library.find((c) => c.card.name === "Sol Ring")!.card.oracleText).toBe(SOL_RING_TEXT);
  });
  test("the real simulation passes at a smoke size", () => {
    const r = synCheck(300);
    expect(r.extraMana).toBe(0);
    expect(r.shortMana).toBe(0);
  });
  test("a fabricated run with extra mana, and one with a land that did not tap, are violations", () => {
    const run = (made: number, played: number): Parameters<typeof synViolations>[0] => ({ manaAt: [[made]], landsInHandGames: { played: [[played]] } }) as never;
    expect(synViolations(run(3, 1), 1, 1).extraMana).toBe(1);
    expect(synViolations(run(0, 1), 1, 1).shortMana).toBe(1);
    expect(synViolations(run(1, 1), 1, 1).first).toBeUndefined();
  });
});

describe("unreadCheck", () => {
  test("a deck of read cards holds no unread card and its P(>=6 on T6) does not move", () => {
    const d = synU();
    const read = { ...d, library: d.library.map((c) => (c.tags === null ? { ...c, tags: d.library[0]!.tags } : c)) };
    const r = unreadCheck(read, ARMS[0], 100);
    expect([r.unreadCards, r.unreadLands, r.p6 - r.p6Printed]).toEqual([0, 0, 0]);
  });
  test("SYN-U holds 63 unread cards, one of them a land read by type line", () => {
    const r = unreadCheck(synU(), ARMS[0], 100);
    expect([r.unreadCards, r.unreadLands, r.unreadLandsByType]).toEqual([63, 1, 1]);
  });
  test("the summary names the largest move", () => {
    const rep = (deck: string, p6: number, p6Printed: number): UnreadReport => ({ deck, arm: "greedy", trials: 10, unreadCards: 2, unreadLands: 1, unreadLandsByType: 1, p6, p6Printed });
    const s = summariseUnread([rep("a", 0.5, 0.5), rep("b", 0.4, 0.6)]);
    expect(s.largest!.deck).toBe("b");
    expect(s.unreadCards).toBe(4);
    expect(s.lines.join("\n")).toContain("-20.00pp");
  });
});
