import { describe, expect, test } from "vitest";
import { referencePayable, type Mana, type RefBonus, type RefCost, type RefPermanent, type RefStep } from "./pay-reference.js";

// Hand-worked cases for the reference model (`pay-reference-ledger.ts`). Each is worked out on paper from the rules the model states, and every one of the review's repros is here.
const land = (m: Mana, ...more: Mana[]): RefPermanent => ({ kinds: ["land"], source: { colours: [m, ...more], amount: 1 } });
const rock = (amount: number, ...colours: Mana[]): RefPermanent => ({ kinds: ["artifact"], source: { colours, amount } });
const cost = (generic: number, ...pips: Mana[][]): RefCost => ({ generic, pips });
const step = (c: RefCost, ...creates: RefPermanent[]): RefStep => ({ cost: c, ...(creates.length > 0 ? { creates } : {}) });
const turn = (board: RefPermanent[], steps: RefStep[], holdUp = 0): boolean => referencePayable({ board, steps, holdUp });
const bonus = (need: RefBonus["need"]): RefPermanent => ({ kinds: ["artifact"], bonus: { need, colours: ["C"] } });

describe("the reference model: one payment at a time", () => {
  test("nothing to pay is payable; a cost needs mana, and its colours", () => {
    expect(turn([], [])).toBe(true);
    expect(turn([], [step(cost(1))])).toBe(false);
    expect(turn([land("G")], [step(cost(1))])).toBe(true);
    expect(turn([land("G")], [step(cost(0, ["U"]))])).toBe(false);
    expect(turn([land("G", "U")], [step(cost(0, ["U"]))])).toBe(true);
    expect(turn([land("G")], [step(cost(0, ["U", "G"]))])).toBe(true);
  });
  test("a tapped source stays tapped: two payments need two sources", () => {
    expect(turn([land("G")], [step(cost(1)), step(cost(1))])).toBe(false);
    expect(turn([land("G"), land("G")], [step(cost(1)), step(cost(1))])).toBe(true);
  });
  test("the pool carries within a phase (106.4): one Sol Ring (two mana) pays two {1}, and not three", () => {
    expect(turn([rock(2, "C")], [step(cost(1)), step(cost(1))])).toBe(true);
    expect(turn([rock(2, "C")], [step(cost(1)), step(cost(1)), step(cost(1))])).toBe(false);
    expect(turn([rock(2, "C")], [step(cost(2))])).toBe(true);
  });
  test("the pool empties at the end of a phase (500.5): the same two {1} in two phases need two taps", () => {
    const phased = (c: RefCost, phase: number): RefStep => ({ cost: c, phase });
    expect(turn([rock(2, "C")], [phased(cost(1), 0), phased(cost(1), 1)])).toBe(false);
    expect(turn([rock(2, "C"), land("G")], [phased(cost(1), 0), phased(cost(1), 1)])).toBe(true);
    expect(turn([rock(2, "C")], [phased(cost(1), 3), phased(cost(1), 3)])).toBe(true);
  });
  test("a unit pays a LATER payment of the phase, never an earlier one: two lands pay {1}{1} then {1}, three units, but the second land cannot pay for the first step if it was not there", () => {
    expect(turn([land("G"), land("G")], [step(cost(1)), step(cost(1))])).toBe(true);
    expect(turn([land("G"), land("G")], [step(cost(1)), step(cost(2))])).toBe(false);
    // The Ring arrives with the first card: it cannot pay the first {1}{1}.
    expect(turn([land("G")], [step(cost(2), rock(2, "C")), step(cost(1))])).toBe(false);
    expect(turn([land("G"), land("G")], [step(cost(2), rock(2, "C")), step(cost(2))])).toBe(true);
  });
  test("what a payment leaves keeps its colour: a Forest tapped for {1} leaves its {G} for a later {G}", () => {
    expect(turn([land("G", "U")], [step(cost(0, ["U"])), step(cost(0, ["G"]))])).toBe(false);
    expect(turn([rock(2, "G")], [step(cost(1)), step(cost(0, ["G"]))])).toBe(true);
    expect(turn([rock(2, "G")], [step(cost(0, ["U"]))])).toBe(false);
  });
  test("the hold-up is whole sources: Sol Ring and two Forests, {C}{G} then a {2} hold-up, is not payable (one Forest is left)", () => {
    const board = [rock(2, "C"), land("G"), land("G")];
    expect(turn(board, [step(cost(0, ["C"], ["G"]))], 2)).toBe(false);
    expect(turn(board, [step(cost(0, ["C"], ["G"]))], 1)).toBe(true);
  });
  test("the GU+GW repro: two lands, G/U and G/W, cannot pay {G}{U} and then {W}, in either order", () => {
    const board = [land("G", "U"), land("G", "W")];
    expect(turn(board, [step(cost(0, ["G"], ["U"])), step(cost(0, ["W"]))])).toBe(false);
    expect(turn(board, [step(cost(0, ["W"])), step(cost(0, ["G"], ["U"]))])).toBe(false);
    expect(turn(board, [step(cost(0, ["G"], ["U"]))])).toBe(true);
    expect(turn(board, [step(cost(0, ["G"])), step(cost(0, ["W"]))])).toBe(true);
  });
});

describe("the reference model: a card does not pay with what it makes", () => {
  const ring = rock(2, "C");
  test("Sol Ring, {1}, then {G}: one Forest cannot pay both (the Ring makes no G)", () => {
    expect(turn([land("G")], [step(cost(1), ring), step(cost(0, ["G"]))])).toBe(false);
    expect(turn([land("G")], [step(cost(1), ring), step(cost(1))])).toBe(true);
  });
  test("a card whose cost is two, paid with the one land and the Ring it makes, is not payable", () => {
    expect(turn([land("G")], [step(cost(2), ring)])).toBe(false);
  });
  test("a fetched land arrives after the spell that fetched it is paid: it cannot pay for it, and pays for the next", () => {
    const forest = land("G");
    expect(turn([land("G")], [step(cost(0, ["G"], ["G"]), forest)])).toBe(false);
    expect(turn([land("G")], [step(cost(1), forest), step(cost(0, ["G"]))])).toBe(true);
  });
  test("a creature enters after it is paid for, so it cannot pay itself: a dork cast with its only mana", () => {
    const dork: RefPermanent = { kinds: ["creature"], source: { colours: ["G"], amount: 1, sick: true } };
    expect(turn([land("G")], [step(cost(1), dork), step(cost(1))])).toBe(false);
  });
});

describe("the reference model: tap bonuses (Forsaken Monument)", () => {
  const wastes = (): RefPermanent => ({ kinds: ["land"], source: { colours: ["C"], amount: 1 } });
  test("the bonus is there only if the bonus permanent is on the battlefield when the source is tapped", () => {
    // Three Wastes, a Monument cast for {2}, then {2}: the third Waste, tapped after the Monument, makes {C}{C}.
    expect(turn([wastes(), wastes(), wastes()], [step(cost(2), bonus("colourless")), step(cost(2))])).toBe(true);
    // The Wastes that paid for the Monument were tapped before it entered: with two Wastes there is no second payment.
    expect(turn([wastes(), wastes()], [step(cost(2), bonus("colourless")), step(cost(1))])).toBe(false);
    // Without a Monument the third Waste makes one mana.
    expect(turn([wastes(), wastes(), wastes()], [step(cost(2)), step(cost(2))])).toBe(false);
  });
  test("a Monument from an earlier turn is on the board for every step: a {C} rock cast this turn pays after it", () => {
    // Six Islands and a Monument already out; Sol Ring costs {1} (an Island), then the Ring {C}{C} plus a bonus {C}: three mana.
    const board = [...Array.from({ length: 6 }, () => land("U")), bonus("colourless")];
    expect(turn(board, [step(cost(1), rock(2, "C")), step(cost(3))])).toBe(true);
    // The bonus is made by tapping the Ring AFTER the Ring is out: a Ring cast this turn pays {1} then {5}, six mana, with five Islands left.
    expect(turn(board, [step(cost(1), rock(2, "C")), step(cost(0, ["U"], ["U"], ["U"], ["U"], ["U"], ["U"]))])).toBe(false);
    expect(turn(board, [step(cost(1), rock(2, "C")), step(cost(0, ["U"], ["U"], ["U"], ["U"], ["U"]))])).toBe(true);
  });
  test("the bonus of a Monument cast this turn does not exist for the steps before it; the review's case: six Islands, Monument ({5}), Ring ({1}), {U}x6", () => {
    // Step 1 {5}: five Islands. Step 2 {1}: the sixth Island. Step 3 {U}x6: only the Ring (C) is left: false.
    const islands = Array.from({ length: 6 }, () => land("U"));
    expect(turn(islands, [step(cost(5), bonus("colourless")), step(cost(1), rock(2, "C")), step(cost(0, ["U"]))])).toBe(false);
    // With a seventh Island it is payable.
    expect(turn([...islands, land("U")], [step(cost(5), bonus("colourless")), step(cost(1), rock(2, "C")), step(cost(0, ["U"]))])).toBe(true);
  });
  test("a bonus colourless need fires only on a tap that made {C}", () => {
    const filter = rock(1, "C", "G");
    const board = [filter, bonus("colourless")];
    expect(turn(board, [step(cost(2))])).toBe(true); // tap for {C}: {C} + bonus {C}
    expect(turn(board, [step(cost(0, ["G"], ["G"]))])).toBe(false); // tap for {G}: one mana, no bonus
  });
  test("a creature need fires on a creature that taps, not on a land or on mana a trigger added", () => {
    const dork: RefPermanent = { kinds: ["creature"], source: { colours: ["G"], amount: 1 } };
    const lotus: RefPermanent = { kinds: [], source: { colours: ["G"], amount: 1, triggered: true } };
    expect(turn([dork, bonus("creature")], [step(cost(2))])).toBe(true);
    expect(turn([land("G"), bonus("creature")], [step(cost(2))])).toBe(false);
    expect(turn([lotus, bonus("colourless")], [step(cost(2))])).toBe(false);
  });
});

describe("the reference model: amount gates read the board at the moment of the tap", () => {
  const gate = { kind: "creature", need: 3 };
  const leafkin: RefPermanent = { kinds: ["creature"], source: { colours: ["G"], amount: 1, amountGate: { gate, amount: 2 } } };
  const creature = (): RefPermanent => ({ kinds: ["creature"] });
  test("Leafkin, a Forest and three Islands: {G}{G} for a Bear (Leafkin is one short of its gate) leaves no {G} for the Elk", () => {
    const board = [land("G"), land("U"), land("U"), land("U"), leafkin, creature()];
    const bear = step(cost(0, ["G"], ["G"]), creature());
    const elk = step(cost(2, ["G"]));
    expect(turn(board, [bear, elk])).toBe(false);
    // Elk first (Forest {G} and two Islands), then the Bear: Leafkin and ... no second G source is left: false as well.
    expect(turn(board, [elk, bear])).toBe(false);
  });
  test("with the gate already holding Leafkin makes two {G}", () => {
    const board = [land("G"), land("U"), land("U"), land("U"), leafkin, creature(), creature()];
    expect(turn(board, [step(cost(0, ["G"], ["G"])), step(cost(2, ["G"]))])).toBe(true);
  });
  test("a creature made by a step opens the gate for later steps: three creatures with the Bear, so Leafkin makes two for the Elk", () => {
    const board = [leafkin, creature()];
    expect(turn(board, [step(cost(0), creature()), step(cost(0, ["G"], ["G"]))])).toBe(true);
    expect(turn(board, [step(cost(0, ["G"], ["G"]))])).toBe(false);
  });
  test("a colour gate adds its colours once it holds", () => {
    const peak: RefPermanent = { kinds: ["land"], source: { colours: ["C"], amount: 1, colourGate: { gate: { kind: "creature", need: 1 }, colours: ["B"] } } };
    expect(turn([peak], [step(cost(0, ["B"]))])).toBe(false);
    expect(turn([peak, { kinds: ["creature"] }], [step(cost(0, ["B"]))])).toBe(true);
  });
});

describe("the reference model: the hold-up", () => {
  const sum3 = rock(3, "C");
  test("the hold-up counts sources left untapped, not mana a paid source made", () => {
    // Forest, Forest and a three-mana source: {G}{G}{1} taps all three (the third makes three and wastes two).
    const board = [land("G"), land("G"), sum3];
    expect(turn(board, [step(cost(1, ["G"], ["G"]))], 2)).toBe(false);
    expect(turn(board, [step(cost(1, ["G"], ["G"]))], 0)).toBe(true);
    expect(turn(board, [step(cost(0, ["G"], ["G"]))], 3)).toBe(true);
    expect(turn(board, [step(cost(0, ["G"], ["G"]))], 4)).toBe(false);
  });
  test("a source that paid is not held; a bonus-doubled source holds two", () => {
    expect(turn([land("G"), land("G")], [step(cost(1))], 1)).toBe(true);
    expect(turn([land("G"), land("G")], [step(cost(1))], 2)).toBe(false);
    expect(turn([rock(1, "C"), bonus("colourless")], [], 2)).toBe(true);
  });
  test("a source made by a step is untapped and holds", () => {
    expect(turn([land("G")], [step(cost(1), rock(2, "C"))], 2)).toBe(true);
  });
});

describe("the review's other repros", () => {
  test("poison: Island + Rock {G} (taps for {C}) + Plain {U}: the Rock cannot be paid, the Plain can", () => {
    const island = land("U");
    expect(turn([island], [step(cost(0, ["G"]), rock(1, "C"))])).toBe(false);
    expect(turn([island], [step(cost(0, ["U"]))])).toBe(true);
  });
  test("the commander burst: Wastes, an Island and two Rock {U}: a colourless land cannot pay either {U}", () => {
    const board = [land("C"), land("U")];
    expect(turn(board, [step(cost(0, ["U"]), rock(1, "C")), step(cost(0, ["U"]), rock(1, "C"))])).toBe(false);
  });
  test("an activation {3}{U} on four Mountains is not payable; on four Mountains and an Island it is", () => {
    const mountains = Array.from({ length: 4 }, () => land("R"));
    expect(turn(mountains, [step(cost(3, ["U"]))])).toBe(false);
    expect(turn([...mountains, land("U")], [step(cost(3, ["U"]))])).toBe(true);
  });
});
