import { describe, expect, it } from "vitest";
import { newGame, resetGame } from "./state.js";
import { EV_STEP_BEGIN, EV_STEP_END, SEAT_STUB, Step, STEP_COUNT, playRound, type TurnHooks } from "./turn.js";

const NAMES = ["untap", "upkeep", "draw", "main1", "begin-combat", "declare-attackers", "declare-blockers", "combat-damage", "end-of-combat", "main2", "end", "cleanup"];

/** Records every event as "B:name:active" / "E:name:active". The pool is filled by every handler, so an StepEnd that did not empty it shows. */
function recorder(): { hooks: TurnHooks; log: string[]; poolAtEnd: number[]; game: ReturnType<typeof newGame> } {
  const game = newGame();
  const log: string[] = [];
  const poolAtEnd: number[] = [];
  const hooks: TurnHooks = {
    handlers: Array.from({ length: STEP_COUNT }, () => null),
    stub: null,
    sink: (kind, step, active) => {
      log.push(`${kind === EV_STEP_BEGIN ? "B" : "E"}:${NAMES[step]}:${active}`);
      if (kind === EV_STEP_END) poolAtEnd.push(game.pool.reduce((a, b) => a + b, 0));
    },
  };
  return { hooks, log, poolAtEnd, game };
}

describe("step loop (E3)", () => {
  it("walks the steps in CR order, each in a Begin/End pair, then the seat-3 end-step stub", () => {
    const { hooks, log, game } = recorder();
    game.attackers = 0;
    playRound(game, hooks, 1);
    const ours = [Step.Untap, Step.Upkeep, Step.Draw, Step.Main1, Step.BeginCombat, Step.DeclareAttackers, Step.EndOfCombat, Step.Main2, Step.End, Step.Cleanup];
    const want: string[] = [];
    for (const s of ours) want.push(`B:${NAMES[s]}:0`, `E:${NAMES[s]}:0`);
    want.push(`B:end:${SEAT_STUB}`, `E:end:${SEAT_STUB}`);
    expect(log).toEqual(want);
    expect(SEAT_STUB).toBe(3);
  });

  it("skips declare-blockers and combat damage with no attackers (CR 506.1, 508.8), and runs them with one", () => {
    const a = recorder();
    playRound(a.game, a.hooks, 1);
    expect(a.log.some((e) => e.includes("declare-blockers") || e.includes("combat-damage"))).toBe(false);
    const b = recorder();
    b.game.attackers = 1;
    playRound(b.game, b.hooks, 1);
    expect(b.log.filter((e) => e.startsWith("B:")).map((e) => e.split(":")[1])).toContain("combat-damage");
    expect(b.log.filter((e) => e.startsWith("B:")).map((e) => e.split(":")[1])).toContain("declare-blockers");
  });

  it("with an attacker, every step runs in CR order: declare attackers, declare blockers, combat damage, end of combat (CR 508-511)", () => {
    const { hooks, log, game } = recorder();
    game.attackers = 1;
    playRound(game, hooks, 1);
    const begins = log.filter((e) => e.startsWith("B:") && e.endsWith(":0")).map((e) => e.split(":")[1]);
    expect(begins).toEqual(NAMES);
    const i = log.indexOf("B:declare-attackers:0");
    expect(log.slice(i, i + 8)).toEqual(["B:declare-attackers:0", "E:declare-attackers:0", "B:declare-blockers:0", "E:declare-blockers:0", "B:combat-damage:0", "E:combat-damage:0", "B:end-of-combat:0", "E:end-of-combat:0"]);
  });

  it("empties the pool at every StepEnd (CR 500.5), the stub's too", () => {
    const { hooks, poolAtEnd, game } = recorder();
    for (let s = 0; s < STEP_COUNT; s++) hooks.handlers[s] = () => { game.pool[2] = 3; };
    hooks.stub = () => { game.pool[0] = 1; };
    playRound(game, hooks, 1);
    expect(poolAtEnd.length).toBe(11);
    expect(poolAtEnd.every((n) => n === 0)).toBe(true);
    expect(Array.from(game.pool)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("runs a handler between its Begin and End, with game.step and game.active set", () => {
    const { hooks, log, game } = recorder();
    hooks.handlers[Step.Draw] = () => { log.push(`H:${game.step}:${game.active}:${game.turn}`); };
    playRound(game, hooks, 4);
    const i = log.indexOf("B:draw:0");
    expect(log.slice(i, i + 3)).toEqual(["B:draw:0", `H:${Step.Draw}:0:4`, "E:draw:0"]);
  });

  it("a 15-turn game runs turn 15's end step and cleanup", () => {
    const { hooks, log, game } = recorder();
    resetGame(game);
    let cleanups = 0;
    hooks.handlers[Step.Cleanup] = () => { cleanups++; };
    for (let turn = 1; turn <= 15; turn++) playRound(game, hooks, turn);
    expect(cleanups).toBe(15);
    expect(game.turn).toBe(15);
    expect(log.filter((e) => e === "B:end:0").length).toBe(15);
    expect(log[log.length - 1]).toBe(`E:end:${SEAT_STUB}`);
  });
});
