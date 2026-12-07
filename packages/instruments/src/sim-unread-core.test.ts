import { describe, expect, test } from "vitest";
import { ARMS, SOL_RING_TEXT, observeUnreadLand, summariseUnread, synCheck, synOk, synU, synViolations, unreadCheck, type UnreadReport } from "./sim-unread-core.js";

describe("SYN-U", () => {
  test("the deck is the spec's 99: 36 read Forests, one unread Forest-typed land, one unread Sol Ring with its printed text, 61 Vanilla 3", () => {
    const d = synU();
    expect(d.library).toHaveLength(99);
    expect(d.library.filter((c) => c.tags === null).map((c) => c.card.name)).toEqual(["Unread Forest", "Sol Ring", ...Array.from({ length: 61 }, (_, i) => `Vanilla 3 ${i}`)]);
    expect(d.library.find((c) => c.card.name === "Sol Ring")!.card.oracleText).toBe(SOL_RING_TEXT);
  });
  test("the real simulation passes at a smoke size, and the unread land was on the battlefield", () => {
    const r = synCheck(300);
    expect([r.extraMana, r.shortMana, r.notOneMana, r.notGreen]).toEqual([0, 0, 0, 0]);
    expect(r.onBoard).toBeGreaterThan(0);
    expect(synOk(r)).toBe(true);
  });
  test("fabricated runs: extra mana, a land that did not tap, an unread land that is never on the board, taps for nothing, or has no {G}", () => {
    const run = (made: number, played: number): Parameters<typeof synViolations>[0] => ({ manaAt: [[made]], landsInHandGames: { played: [[played]] } }) as never;
    expect(synViolations(run(3, 1), 1, 1).extraMana).toBe(1);
    expect(synViolations(run(0, 1), 1, 1).shortMana).toBe(1);
    expect(synViolations(run(1, 1), 1, 1).first).toBeUndefined();
    const view = (landSources: { name: string; mana: number; colors: number }[], landNames = ["Unread Forest"]): Parameters<typeof observeUnreadLand>[1] => ({ trial: 0, turn: 1, landNames, landSources });
    const seen = (v: Parameters<typeof observeUnreadLand>[1]): ReturnType<typeof synViolations> => { const a = { onBoard: 0, notOneMana: 0, notGreen: 0 } as Parameters<typeof observeUnreadLand>[0]; observeUnreadLand(a, v); return synViolations(run(1, 1), 1, 1, a); };
    expect(synOk(seen(view([{ name: "Unread Forest", mana: 1, colors: 16 }])))).toBe(true);
    expect(synOk(seen(view([], [])))).toBe(false);
    expect(seen(view([])).notOneMana).toBe(1);
    expect(seen(view([{ name: "Unread Forest", mana: 1, colors: 1 << 5 }])).notGreen).toBe(1);
    expect(seen(view([{ name: "Unread Forest", mana: 2, colors: 16 }])).notOneMana).toBe(1);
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
