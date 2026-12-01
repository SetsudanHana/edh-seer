import { describe, expect, test } from "vitest";
import { matrixCommanders, matrixFile, matrixLine, matrixOracle, reasonTag } from "./matrix-oracle.js";
import type { DeckCard, Hierarchy } from "./types.js";
import fixtures from "./fixtures/matrix-oracle-1901.json" with { type: "json" };

/** THE BRUTE-FORCE MATRIX (#1901). Fixtures are STORED rows (`cards` + `cardTagsDerived`), captured from the corpus; the printed
 *  text each assertion leans on is quoted beside it. */
const H: Hierarchy = {};
const all = fixtures as unknown as DeckCard[];
const get = (n: string): DeckCard => all.find((d) => d.card.name === n)!;
const samut = get("Samut, the Driving Force");
const cell = (rows: ReturnType<typeof matrixOracle>, card: string) => rows[0]!.cells.find((c) => c[0] === card);

describe("matrixOracle", () => {
  test("a static-phase reason with no event key is a cell: Samut's 'Other creatures you control get +X/+0' pumps A.I.M. Synthoids", () => {
    // Samut, the Driving Force: "Other creatures you control get +X/+0, where X is your speed." A.I.M. Synthoids is a colourless
    // Artifact Creature, "When this creature enters, surveil 2."
    expect(cell(matrixOracle([samut], all, H), "A.I.M. Synthoids")).toEqual(["A.I.M. Synthoids", ["static:pump"], []]);
  });

  test("an off-identity card is absent: Man-o'-War (blue) is pumped by Samut's printed text but is not in Samut's G/R/W deck", () => {
    expect(get("Man-o'-War").card.colorIdentity).toEqual(["U"]);
    expect(cell(matrixOracle([samut], all, H), "Man-o'-War")).toBeUndefined();
    expect(JSON.stringify(matrixOracle([samut], all, H))).not.toContain("Man-o'-War");
  });

  test("a meld pair puts the meld reason in F: Mishra 'meld them into Mishra, Lost to Phyrexia' with Phyrexian Dragon Engine '(Melds with Mishra, Claimed by Gix.)'", () => {
    const c = cell(matrixOracle([get("Mishra, Claimed by Gix")], all, H), "Phyrexian Dragon Engine");
    expect(c?.[1]).toContain("meld");
    expect(c?.[2]).not.toContain("meld");
  });

  test("a per-graveyard scales reason carries ~gy: Chitin Gravestalker 'costs {1} less ... for each artifact and/or creature card in your graveyard'", () => {
    // Surveil 2 on A.I.M. Synthoids puts cards into the graveyard; Gravestalker is the commander slot here, Synthoids the card (R).
    const c = cell(matrixOracle([get("Chitin Gravestalker")], all, H), "A.I.M. Synthoids");
    expect(c?.[2]).toContain("scales:creature~gy");
    expect(reasonTag({ tag: "scales:creature", scaling: "per-graveyard" })).toBe("scales:creature~gy");
    expect(reasonTag({ tag: "scales:creature", scaling: "per-creature" })).toBe("scales:creature");
    expect(reasonTag({ tag: "attacks:creature", scaling: "per-graveyard" })).toBe("attacks:creature");
  });

  test("the commander is not its own card, and the cards are sorted by name with lists sorted and deduplicated", () => {
    const row = matrixOracle([samut], all, H)[0]!;
    expect(row.cells.some((c) => c[0] === samut.card.name)).toBe(false);
    const names = row.cells.map((c) => c[0]);
    expect(names).toEqual([...names].sort());
    for (const [, f, r] of row.cells) { expect(f).toEqual([...new Set(f)].sort()); expect(r).toEqual([...new Set(r)].sort()); }
  });

  test("a name held by two documents throws, for a column and for a row", () => {
    const twin = { ...get("A.I.M. Synthoids"), card: { ...get("A.I.M. Synthoids").card, _id: "other" } } as DeckCard;
    expect(() => matrixOracle([samut], [...all, twin], H)).toThrow(/two card documents are named "A\.I\.M\. Synthoids"/);
    const mishra2 = { ...get("Mishra, Claimed by Gix"), card: { ...get("Mishra, Claimed by Gix").card, _id: "other" } } as DeckCard;
    expect(() => matrixCommanders([...all, mishra2])).toThrow(/two commander documents are named "Mishra, Claimed by Gix"/);
  });

  test("two runs and a shuffled card order give byte-identical output", () => {
    const run = (cards: DeckCard[]) => matrixFile(matrixOracle([samut, get("Mishra, Claimed by Gix")], cards, H));
    const a = run(all);
    expect(run(all)).toBe(a);
    expect(run([...all].reverse())).toBe(a);
    expect(run([all[3]!, all[0]!, all[5]!, all[1]!, all[4]!, all[2]!])).toBe(a);
  });

  test("the byte format: one JSON line per commander, \\n between, no trailing newline", () => {
    const rows = matrixOracle([samut, get("Mishra, Claimed by Gix")], all, H);
    const text = matrixFile(rows);
    expect(text.endsWith("\n")).toBe(false);
    expect(text.split("\n")).toHaveLength(2);
    expect(text.split("\n")[0]).toBe(matrixLine(rows[0]!));
    expect(text.startsWith(`{"c":"Samut, the Driving Force","cells":[[`)).toBe(true);
  });
});
