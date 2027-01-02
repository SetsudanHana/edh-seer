import { describe, expect, test } from "vitest";
import { deriveAsCorpus, deriveGrammarOnly, grammarOnlyReading } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Step, Unit } from "../schema.js";
import fixtures from "./effect-if.fixtures.json" with { type: "json" };

/** A CONDITION INSIDE AN EFFECT, AND "YOU MAY ... IF YOU DO, ..." (#1993, CR 608.2c, 118.12): `effect-if.ts`. The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-02. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, edit: (text: string) => string = (x) => x): Unit[] => {
  const f = F[name]!, source = { ...f.source, oracleText: edit(f.source.oracleText) };
  if (f.canonical.length > 0) return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source, isToken: false }).tags.units!;
  // A card nobody normalised is read by the grammar alone.
  const g = grammarOnlyReading(source as never, undefined)!;
  return deriveGrammarOnly(source as never, name, name, g.g).units!;
};
const of = (name: string, clause: number, edit?: (text: string) => string): Unit => units(name, edit).find((u) => u.clause === clause)!;
/** A step in short: its action, its number, and the condition it asks. */
const short = (s: Step): string => {
  const a = s.amount, n = a === undefined ? "" : "fixed" in a ? ` ${a.fixed}` : "x" in a ? " X" : "count" in a ? ` ${typeof a.count === "string" ? a.count : JSON.stringify(a.count)}${a.times === undefined ? "" : ` x${a.times}`}` : " ?";
  const on = s.on === undefined ? "" : ` ${s.on.not === true ? "unless" : "if"} ${(({ text: _t, kind, ...x }) => `${kind}${Object.keys(x).length === 0 ? "" : ` ${JSON.stringify(x)}`}`)(s.on.if as { text: string; kind: string })}`;
  return `${s.op}${n}${s.upTo === true ? " at most" : ""}${s.whole === true ? " or none" : ""}${s.or === undefined ? "" : " or a permanent"}${s.look === undefined ? "" : ` ${JSON.stringify(s.look)}`}${on}`;
};
const read = (u: Unit): unknown => { const c = u.counted; return c === undefined ? undefined : { steps: c.steps.map(short), ...(c.beside === undefined ? {} : { beside: c.beside }), ...(c.gained === undefined ? {} : { gained: c.gained }), ...(c.needs === undefined ? {} : { needs: c.needs }), ...(c.cost === undefined ? {} : { cost: Object.keys(c.cost) }), ...(c.header === undefined ? {} : { events: c.header.events }) }; };
const mine = (type: string): object => ({ of: [{ control: "you", token: null, type }] });
const LAND = { control: "you", token: null, type: "land" };

describe("each card of the families, once", () => {
  test.each<[string, number, Record<string, unknown>]>([
    // "If" that changes nothing for us.
    ["Transpose", 1, { steps: ["draw 1", "discard 1", "lose-life 1"], beside: ["a token that only hits opponents", "the second cast out of exile"] }],
    ["Dark Dabbling", 1, { steps: ["draw 1"], beside: ["regeneration, and nothing is destroyed"], needs: "creature" }],
    ["Ajani's Chosen", 1, { steps: ["create 1"], beside: ["an Aura put on the token, and nobody attacks"] }],
    ["Increasing Devotion", 1, { steps: ["create 5"], beside: ["more of them for a cast from the graveyard"] }],
    ["Finale of Glory", 1, { steps: ["create X"], beside: ["more for an X of ten"] }],
    ["Chart a Course", 1, { steps: ["draw 2", "discard 1"] }],
    ["Sazacap's Brew", 3, { steps: ["draw 2"], beside: ["a gift, which is never promised"] }],
    // Two branches.
    ["Visions of Beyond", 1, { steps: ['draw 1 unless yard {"need":20}', 'draw 3 if yard {"need":20}'] }],
    ["Tezzeret, Artifice Master", 2, { steps: ['draw 1 unless control {"need":3,"nouns":["artifact"]}', 'draw 2 if control {"need":3,"nouns":["artifact"]}'] }],
    ["Jace, the Perfected Mind", 3, { steps: ['draw 3 if yard {"need":20}', 'draw 1 unless yard {"need":20}'], beside: ["cards an opponent mills"] }],
    ["Omnath, Locus of the Roil", 2, { steps: ['draw 1 if control {"need":8,"nouns":["land"]}'], beside: ["a +1/+1 counter on one creature, and nobody attacks"] }],
    ["Roadside Reliquary", 2, { steps: ['draw 1 if control {"need":1,"nouns":["artifact"]}', 'draw 1 if control {"need":1,"nouns":["enchantment"]}'] }],
    ["Conquest Mission", 1, { steps: ["add-counter 1", 'create 1 unless counters {"need":6,"counter":"quest"}', 'create 2 if counters {"need":6,"counter":"quest"}'] }],
    ["Cemetery Recruitment", 1, { steps: ["return", 'draw 1 if shown {"of":[{"control":"you","token":null,"subtype":"zombie"}]}'] }],
    // A payment as it resolves.
    ["Well of Lost Dreams", 1, { steps: ["draw paid"], gained: "mana" }],
    ["Niv-Mizzet, Ghost Counsel", 2, { steps: ["draw paid"], gained: "life" }],
    ["Ripples of Undeath", 1, { steps: ['put {"n":3,"how":"mill","takes":[{"n":1,"pay":{"mana":"{1}","life":3}}],"rest":"graveyard"}'], events: ["first-main"] }],
    // The top card.
    ["Gathering Stone", 3, { steps: ['put {"n":1,"how":"look","takes":[{"of":[{"control":"you","token":null,"chosenType":true,"chosenKind":"creature-type"}],"n":1}],"rest":"graveyard","may":true}'], events: ["enters", "upkeep"] }],
    ["Territory Culler", 3, { steps: [`put {"n":1,"how":"look","takes":[${JSON.stringify({ ...mine("creature"), n: 1 })}],"rest":"graveyard","may":true}`] }],
    ["Nylea, Keen-Eyed", 4, { steps: [`put {"n":1,"how":"reveal","takes":[${JSON.stringify({ ...mine("creature"), n: 1 })}],"rest":"graveyard","may":true}`] }],
    ["Druidic Satchel", 1, { steps: ["reveal", `create 1 if shown ${JSON.stringify(mine("creature"))}`, `put {"n":1,"how":"reveal","takes":[{"of":[${JSON.stringify(LAND)}],"n":1,"to":"battlefield"}],"rest":"top"}`, 'gain-life 2 if shown {"of":[{"control":"you","token":null,"notType":["creature","land"]}]}'] }],
    ["B'Elanna Torres, Scrapper", 2, { steps: ["surveil 2", "reveal", `draw 1 if shown ${JSON.stringify(mine("artifact"))}`, `add-counter 2 unless shown ${JSON.stringify(mine("artifact"))}`] }],
    ["Thrasios, Triton Hero", 1, { steps: ["scry 1", "reveal", `put {"n":1,"how":"reveal","takes":[{"of":[${JSON.stringify(LAND)}],"n":1,"to":"battlefield","tapped":true}],"rest":"top"}`, `draw 1 unless shown ${JSON.stringify(mine("land"))}`] }],
    ["Elven Farsight", 1, { steps: ["scry 3", "reveal", `draw 1 if shown ${JSON.stringify(mine("creature"))}`] }],
    // Cards given up, then a draw.
    ["Titan of Littjara", 3, { steps: ['draw {"control":"you","token":null,"type":"creature","other":true,"chosenType":true,"chosenKind":"creature-type"}', "discard 1 if did"], events: ["enters", "attacks"] }],
    ["Ashling, Rekindled // Ashling, Rimebound", 1, { steps: ["draw 1"], cost: ["discard"], beside: ["the turning over, which is never made"], events: ["enters"] }],
    ["Thrilling Discovery", 1, { steps: ["gain-life 2", "discard 2 at most or none", "draw 3 if did"] }],
    ["Chandra, Spark Hunter", 2, { steps: ["discard 1 at most or a permanent", "draw discarded"] }],
    ["Quintorius, History Chaser", 2, { steps: ["discard 1 at most", "draw discarded x2", "mill 1 if did"] }],
  ])("%s, clause %i", (name, clause, says) => {
    const u = of(name, clause);
    expect(read(u)).toEqual(says);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
  // The same words on other cards.
  test.each<[string, number, string[]]>([
    ["Secrets of the Golden City", 2, ["draw 2 unless blessing", "draw 3 if blessing"]], ["Zimone, Quandrix Prodigy", 2, ['draw 1 unless control {"need":8,"nouns":["land"]}', 'draw 2 if control {"need":8,"nouns":["land"]}']],
    ["Sarinth Steelseeker", 1, [`put {"n":1,"how":"look","takes":[{"of":[${JSON.stringify(LAND)}],"n":1}],"rest":"graveyard","may":true}`]],
  ])("%s, clause %i", (name, clause, steps) => expect(read(of(name, clause))).toEqual({ steps }));
  test("the two branches ask one condition, in the same words", () => { const [a, b] = of("Tezzeret, Artifice Master", 2).counted!.steps; expect(a!.on!.if).toEqual(b!.on!.if); expect(a!.on!.if.text).toBe("you control three or more artifacts"); });
  test("the token of a branch keeps the ability it is made by", () => { const [, a, b] = of("Conquest Mission", 1).counted!.steps; expect(a!.abilities).toBeDefined(); expect(b!.abilities).toEqual(a!.abilities); });
});

describe("what is not read", () => {
  // Each printed beside one that is: a copy, a card that comes back from the graveyard, an opponent's card, an untapping, "as long as it is in exile".
  test.each(["Scute Swarm", "Masked Admirers", "Centaur Vinecrasher", "Vivi's Persistence", "Endless Ranks of HYDRA", "Hormagaunt Horde", "Old One Eye", "Key to the City", "Ghostly Pilferer", "Yuna's Decision", "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki", "Furious Rise", "Superior Foes of Spider-Man", "Call of the Ring", "Currency Converter", "Protection Racket", "Deadbridge Chant", "Meren of Clan Nel Toth", "Flameshadow Conjuring", "Mirrorworks", "Inalla, Archmage Ritualist", "Riku of Two Reflections", "Rite of Replication", "Necrodominance", "Mila, Crafty Companion // Lukka, Wayward Bonder"])("%s", (name) => {
    const made = units(name).flatMap((u) => u.counted === undefined || u.counted.skips !== undefined ? [] : [read(u)]);
    expect(made).toEqual([]);
  });
  // One word more, or another, and the clause stays as it was.
  test.each<[string, number, string, string]>([
    ["Tezzeret, Artifice Master", 2, "If you control three or more artifacts", "If an opponent controls three or more artifacts"],
    ["Tezzeret, Artifice Master", 2, "draw two cards instead.", "draw two cards instead. Scry 2."],
    ["Visions of Beyond", 1, "If a graveyard has", "If an opponent's graveyard has"],
    ["Well of Lost Dreams", 1, "draw X cards.", "draw X cards and lose X life."],
    ["Well of Lost Dreams", 1, "less than or equal to", "greater than"],
    ["Niv-Mizzet, Ghost Counsel", 2, "If you do, draw", "When you do, draw"],
    ["Ripples of Undeath", 1, "put a card from among those cards into your hand", "put two cards from among those cards into your hand"],
    ["Thrilling Discovery", 1, "If you do", "When you do"],
    ["Titan of Littjara", 3, "If you do, discard a card", "If you do, discard two cards"],
    ["Gathering Stone", 3, "at the beginning of your upkeep", "at the beginning of each upkeep"],
    ["Omnath, Locus of the Roil", 2, "target Elemental you control", "target creature you control"],
    ["Ajani's Chosen", 1, "you may attach it to the token", "attach it to the token"],
    ["Transpose", 1, "deals 1 damage to each opponent", "deals 1 damage to each player"],
    ["Quintorius, History Chaser", 2, "then mill a card", "then exile a card"],
  ])("%s, clause %i, with \"%s\" made \"%s\"", (name, clause, was, now) => {
    expect(F[name]!.source.oracleText).toContain(was);
    expect(read(of(name, clause, (t) => t.replace(was, now)))).toBeUndefined();
  });
  test("a type nobody chose is no type", () => expect(read(of("Titan of Littjara", 3, (t) => t.replace("As this creature enters, choose a creature type.\n", "Vigilance\n")))).toBeUndefined());
});
